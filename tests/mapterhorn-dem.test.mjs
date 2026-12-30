import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ancestorTile,
  decodeTerrariumElevation,
  encodeTerrariumElevation,
  mapterhornHttpsTileUrl,
  parseMapterhornTileUrl,
  resolveMapterhornDemTile,
  upsampleParentDemTile,
} from '../src/map/mapterhornDem.ts'
import { MAPTERHORN_TILE_URL, buildTerrainStyle } from '../src/map/styles.ts'
import {
  isExpectedEmptyDemTile,
  shouldCountTileFailure,
} from '../src/map/tileNotice.ts'
import { apply3DViewState } from '../src/map/terrain3d.ts'

function rgbaTile(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y)
      const i = (y * width + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = 255
    }
  }
  return { width, height, data }
}

function elevationAt(tile, x, y) {
  const i = (y * tile.width + x) * 4
  return decodeTerrariumElevation(tile.data[i], tile.data[i + 1], tile.data[i + 2])
}

test('Mapterhorn protocol URLs parse z/x/y and parent tiles cover missing children', () => {
  assert.deepEqual(parseMapterhornTileUrl('mapterhorn://tiles.mapterhorn.com/14/8761/6088.webp'), {
    z: 14,
    x: 8761,
    y: 6088,
  })
  assert.deepEqual(parseMapterhornTileUrl('https://tiles.mapterhorn.com/15/17522/12176.webp'), {
    z: 15,
    x: 17522,
    y: 12176,
  })
  assert.deepEqual(ancestorTile({ z: 15, x: 17522, y: 12176 }, 2), { z: 13, x: 4380, y: 3044 })
  assert.equal(MAPTERHORN_TILE_URL, 'mapterhorn://tiles.mapterhorn.com/{z}/{x}/{y}.webp')
  assert.equal(
    mapterhornHttpsTileUrl({ z: 12, x: 1983, y: 1537 }),
    'https://tiles.mapterhorn.com/12/1983/1537.webp',
  )
})

test('Terrarium encode and decode keep elevation bytes lossless', () => {
  for (const elevation of [-32768, -12.5, 0, 0.25, 812.75, 8848, 32767.996]) {
    const [r, g, b] = encodeTerrariumElevation(elevation)
    const decoded = decodeTerrariumElevation(r, g, b)
    assert.ok(Math.abs(decoded - elevation) < 1 / 256, `${elevation} -> ${decoded}`)
  }
})

test('missing high-zoom DEM tiles upsample the parent Terrarium quadrant', () => {
  const parent = rgbaTile(4, 4, (x, y) => {
    const elevation = x < 2 && y < 2 ? 120 : x >= 2 && y < 2 ? 240 : x < 2 ? 360 : 480
    return encodeTerrariumElevation(elevation)
  })
  const child = upsampleParentDemTile(parent, { z: 14, x: 3, y: 2 }, { z: 13, x: 1, y: 1 }, 4)
  assert.equal(child.width, 4)
  assert.equal(child.height, 4)
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      assert.equal(elevationAt(child, x, y), 240)
    }
  }
})

test('Rome z14/z15 404s fall back to the nearest parent DEM tile', async () => {
  const fetches = []
  const parentBytes = new Uint8Array([1, 2, 3, 4]).buffer
  const resolved = await resolveMapterhornDemTile(
    { z: 15, x: 17522, y: 12176 },
    {
      fetchTile: async (coord) => {
        fetches.push(`${coord.z}/${coord.x}/${coord.y}`)
        if (coord.z >= 14) return { status: 404 }
        return { status: 200, bytes: parentBytes }
      },
      upsampleParent: async (bytes, child, ancestor) => {
        assert.equal(bytes, parentBytes)
        assert.deepEqual(child, { z: 15, x: 17522, y: 12176 })
        assert.deepEqual(ancestor, { z: 13, x: 4380, y: 3044 })
        return new Uint8Array([9, 9, 9]).buffer
      },
    },
  )
  assert.deepEqual(fetches, ['15/17522/12176', '14/8761/6088', '13/4380/3044'])
  assert.deepEqual([...new Uint8Array(resolved)], [9, 9, 9])
})

test('ocean DEM 404s stay empty after every ancestor is missing, and 503s still fail', async () => {
  await assert.rejects(
    () =>
      resolveMapterhornDemTile(
        { z: 6, x: 29, y: 24 },
        {
          fetchTile: async () => ({ status: 404 }),
          upsampleParent: async () => {
            throw new Error('ocean tiles should not upsample')
          },
        },
      ),
    /404/,
  )
  await assert.rejects(
    () =>
      resolveMapterhornDemTile(
        { z: 14, x: 8761, y: 6088 },
        {
          fetchTile: async () => ({
            status: 'error',
            code: 503,
            error: new Error('AJAXError: 503: https://tiles.mapterhorn.com/14/8761/6088.webp'),
          }),
        },
      ),
    /503/,
  )
  assert.equal(
    isExpectedEmptyDemTile(
      'mapterhorn-hillshade',
      new Error('AJAXError: 404: https://tiles.mapterhorn.com/6/29/24.webp'),
    ),
    true,
  )
  assert.equal(
    shouldCountTileFailure({
      sourceId: 'mapterhorn-hillshade',
      error: new Error('AJAXError: 404: https://tiles.mapterhorn.com/14/8761/6088.webp'),
      styleId: 'terrain',
    }),
    false,
  )
})

test('Terrain and 3D DEM sources load through the parent-fallback protocol', () => {
  const terrain = buildTerrainStyle({
    version: 8,
    sources: { openmaptiles: { type: 'vector', tiles: ['https://example.test/{z}/{x}/{y}.pbf'] } },
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#fff' } }],
  })
  assert.equal(terrain.sources['mapterhorn-hillshade'].tiles[0], MAPTERHORN_TILE_URL)
  assert.equal(terrain.sources['mapterhorn-hillshade-underlay'].tiles[0], MAPTERHORN_TILE_URL)

  const sources = new Map()
  apply3DViewState(
    {
      isStyleLoaded: () => true,
      getSource: (id) => sources.get(id),
      addSource: (id, def) => sources.set(id, def),
      getLayer: () => undefined,
      setLayoutProperty: () => {},
      getTerrain: () => null,
      setTerrain: () => {},
      setMaxPitch: () => {},
      getPitch: () => 0,
      getBearing: () => 0,
      easeTo: () => {},
      jumpTo: () => {},
    },
    { terrain: true, buildings: false, fallbackActive: false, reason: null },
    { reducedMotion: true },
  )
  assert.equal(sources.get('mapterhorn-terrain').tiles[0], MAPTERHORN_TILE_URL)
  assert.equal(sources.get('mapterhorn-terrain').minzoom, 2)
})
