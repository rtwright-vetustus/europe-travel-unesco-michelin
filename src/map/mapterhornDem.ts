export const MAPTERHORN_PROTOCOL = 'mapterhorn'
export const MAPTERHORN_HTTPS_ORIGIN = 'https://tiles.mapterhorn.com'
export const MAPTERHORN_PROTOCOL_TILE_URL = `${MAPTERHORN_PROTOCOL}://tiles.mapterhorn.com/{z}/{x}/{y}.webp`
export const MAPTERHORN_DEM_MINZOOM = 2
export const MAPTERHORN_MAX_ANCESTOR_LEVELS = 10
export const MAPTERHORN_DEM_TILE_SIZE = 512

export type MapterhornTileCoord = {
  z: number
  x: number
  y: number
}

export type RgbaTile = {
  width: number
  height: number
  data: Uint8ClampedArray
}

export type FetchedDemTile =
  | { status: 200; bytes: ArrayBuffer }
  | { status: 404 }
  | { status: 'error'; code: number; error: Error }

export type FetchDemTile = (
  coord: MapterhornTileCoord,
  signal?: AbortSignal,
) => Promise<FetchedDemTile>

export type UpsampleParentTile = (
  parentBytes: ArrayBuffer,
  child: MapterhornTileCoord,
  ancestor: MapterhornTileCoord,
) => Promise<ArrayBuffer | ImageBitmap>

const TILE_URL_RE =
  /^(?:mapterhorn:\/\/)?(?:https:\/\/)?(?:tiles\.mapterhorn\.com\/)?(\d+)\/(\d+)\/(\d+)(?:\.webp)?$/i

let protocolRegistered = false
const resolvedTileCache = new Map<string, Promise<ArrayBuffer | ImageBitmap>>()

export function mapterhornHttpsTileUrl(coord: MapterhornTileCoord): string {
  return `${MAPTERHORN_HTTPS_ORIGIN}/${coord.z}/${coord.x}/${coord.y}.webp`
}

export function tileCacheKey(coord: MapterhornTileCoord): string {
  return `${coord.z}/${coord.x}/${coord.y}`
}

export function parseMapterhornTileUrl(url: string): MapterhornTileCoord {
  const trimmed = url.trim()
  const withoutProtocol = trimmed.replace(/^mapterhorn:\/\//i, '')
  const match = TILE_URL_RE.exec(withoutProtocol) ?? TILE_URL_RE.exec(trimmed)
  if (!match) {
    throw new Error(`Unsupported Mapterhorn tile URL: ${url}`)
  }
  return {
    z: Number(match[1]),
    x: Number(match[2]),
    y: Number(match[3]),
  }
}

export function ancestorTile(child: MapterhornTileCoord, deltaZ: number): MapterhornTileCoord {
  if (deltaZ < 0) throw new RangeError(`Ancestor delta must be >= 0, got ${deltaZ}`)
  return {
    z: child.z - deltaZ,
    x: child.x >> deltaZ,
    y: child.y >> deltaZ,
  }
}

export function decodeTerrariumElevation(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768
}

export function encodeTerrariumElevation(elevation: number): [number, number, number] {
  const value = Math.min(Math.max(elevation + 32768, 0), 256 * 256 - 1 / 256)
  const r = Math.min(255, Math.floor(value / 256))
  const g = Math.min(255, Math.floor(value) % 256)
  const b = Math.min(255, Math.round((value - Math.floor(value)) * 256))
  return [r, g, b]
}

export function upsampleParentDemTile(
  parent: RgbaTile,
  child: MapterhornTileCoord,
  ancestor: MapterhornTileCoord,
  tileSize = MAPTERHORN_DEM_TILE_SIZE,
): RgbaTile {
  const deltaZ = child.z - ancestor.z
  if (deltaZ < 1) {
    throw new RangeError(`Child zoom ${child.z} must be greater than ancestor zoom ${ancestor.z}`)
  }
  const scale = 1 << deltaZ
  const expected = ancestorTile(child, deltaZ)
  if (expected.x !== ancestor.x || expected.y !== ancestor.y) {
    throw new Error(
      `Ancestor ${ancestor.z}/${ancestor.x}/${ancestor.y} does not cover child ${child.z}/${child.x}/${child.y}`,
    )
  }

  const srcWidth = parent.width / scale
  const srcHeight = parent.height / scale
  const originX = (child.x - (ancestor.x << deltaZ)) * srcWidth
  const originY = (child.y - (ancestor.y << deltaZ)) * srcHeight
  const data = new Uint8ClampedArray(tileSize * tileSize * 4)

  for (let y = 0; y < tileSize; y += 1) {
    const srcY = Math.min(parent.height - 1, Math.floor(originY + ((y + 0.5) * srcHeight) / tileSize))
    for (let x = 0; x < tileSize; x += 1) {
      const srcX = Math.min(parent.width - 1, Math.floor(originX + ((x + 0.5) * srcWidth) / tileSize))
      const srcIndex = (srcY * parent.width + srcX) * 4
      const elevation = decodeTerrariumElevation(
        parent.data[srcIndex] ?? 0,
        parent.data[srcIndex + 1] ?? 0,
        parent.data[srcIndex + 2] ?? 0,
      )
      const [r, g, b] = encodeTerrariumElevation(elevation)
      const destIndex = (y * tileSize + x) * 4
      data[destIndex] = r
      data[destIndex + 1] = g
      data[destIndex + 2] = b
      data[destIndex + 3] = 255
    }
  }

  return { width: tileSize, height: tileSize, data }
}

export async function fetchMapterhornHttpsTile(
  coord: MapterhornTileCoord,
  signal?: AbortSignal,
): Promise<FetchedDemTile> {
  const url = mapterhornHttpsTileUrl(coord)
  // Keep the HTTPS URL so the service worker can still serve Cache Storage hits
  // from earlier visits and from tiles viewed while an offline pack was saved.
  const response = await fetch(url, { signal, cache: 'default' })
  if (response.status === 404) return { status: 404 }
  if (!response.ok) {
    return {
      status: 'error',
      code: response.status,
      error: new Error(`AJAXError: ${response.status}: ${url}`),
    }
  }
  return { status: 200, bytes: await response.arrayBuffer() }
}

function sniffDemImageType(bytes: ArrayBuffer): string {
  const header = new Uint8Array(bytes)
  if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
    return 'image/png'
  }
  return 'image/webp'
}

export async function decodeDemImageBytes(bytes: ArrayBuffer): Promise<RgbaTile> {
  if (typeof ImageDecoder === 'function') {
    try {
      const decoder = new ImageDecoder({
        data: bytes,
        type: sniffDemImageType(bytes),
        colorSpaceConversion: 'none',
        preferAnimation: false,
      })
      try {
        const { image } = await decoder.decode()
        try {
          const format = 'RGBA'
          const raw = new Uint8ClampedArray(image.allocationSize({ format }))
          await image.copyTo(raw, { format })
          return { width: image.displayWidth, height: image.displayHeight, data: raw }
        } finally {
          image.close()
        }
      } finally {
        decoder.close()
      }
    } catch {
      // Safari and Firefox builds without a working ImageDecoder fall through to canvas.
    }
  }

  const blob = new Blob([bytes], { type: sniffDemImageType(bytes) })
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  })
  try {
    const canvas =
      typeof OffscreenCanvas === 'function'
        ? new OffscreenCanvas(bitmap.width, bitmap.height)
        : Object.assign(document.createElement('canvas'), {
            width: bitmap.width,
            height: bitmap.height,
          })
    const context = canvas.getContext('2d', {
      willReadFrequently: true,
      colorSpace: 'srgb',
    })
    if (!context) throw new Error('Could not decode Mapterhorn DEM tile')
    context.drawImage(bitmap, 0, 0)
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height, {
      colorSpace: 'srgb',
    })
    return { width: image.width, height: image.height, data: image.data }
  } finally {
    bitmap.close()
  }
}

async function rgbaTileToBitmap(tile: RgbaTile): Promise<ImageBitmap> {
  const pixels = new Uint8ClampedArray(tile.data.length)
  pixels.set(tile.data)
  const imageData = new ImageData(pixels, tile.width, tile.height)
  return createImageBitmap(imageData, {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  })
}

export async function upsampleParentDemBytes(
  parentBytes: ArrayBuffer,
  child: MapterhornTileCoord,
  ancestor: MapterhornTileCoord,
): Promise<ImageBitmap> {
  const parent = await decodeDemImageBytes(parentBytes)
  return rgbaTileToBitmap(upsampleParentDemTile(parent, child, ancestor))
}

export async function resolveMapterhornDemTile(
  coord: MapterhornTileCoord,
  options: {
    fetchTile?: FetchDemTile
    upsampleParent?: UpsampleParentTile
    minzoom?: number
    maxAncestorLevels?: number
    signal?: AbortSignal
  } = {},
): Promise<ArrayBuffer | ImageBitmap> {
  const fetchTile = options.fetchTile ?? fetchMapterhornHttpsTile
  const upsampleParent = options.upsampleParent ?? upsampleParentDemBytes
  const minzoom = options.minzoom ?? MAPTERHORN_DEM_MINZOOM
  const maxAncestorLevels = options.maxAncestorLevels ?? MAPTERHORN_MAX_ANCESTOR_LEVELS

  const direct = await fetchTile(coord, options.signal)
  if (direct.status === 200) return direct.bytes
  if (direct.status !== 404) throw direct.error

  const lowestZ = Math.max(coord.z - maxAncestorLevels, minzoom)
  for (let z = coord.z - 1; z >= lowestZ; z -= 1) {
    const ancestor = ancestorTile(coord, coord.z - z)
    const parent = await fetchTile(ancestor, options.signal)
    if (parent.status === 200) {
      return upsampleParent(parent.bytes, coord, ancestor)
    }
    if (parent.status !== 404) throw parent.error
  }

  throw new Error(`AJAXError: 404: ${mapterhornHttpsTileUrl(coord)}`)
}

export async function loadMapterhornProtocolTile(
  url: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer | ImageBitmap> {
  const coord = parseMapterhornTileUrl(url)
  const key = tileCacheKey(coord)
  const cached = resolvedTileCache.get(key)
  if (cached) return cached
  const pending = resolveMapterhornDemTile(coord, { signal }).catch((error) => {
    resolvedTileCache.delete(key)
    throw error
  })
  resolvedTileCache.set(key, pending)
  return pending
}

export function registerMapterhornMapLibreProtocol(
  addProtocolFn: (
    name: string,
    handler: (
      params: { url: string },
      abortController: AbortController,
    ) => Promise<{ data: ArrayBuffer | ImageBitmap }>,
  ) => void,
): void {
  if (protocolRegistered) return
  protocolRegistered = true
  addProtocolFn(MAPTERHORN_PROTOCOL, async (params, abortController) => ({
    data: await loadMapterhornProtocolTile(params.url, abortController?.signal),
  }))
}

export function resetMapterhornDemCacheForTests(): void {
  resolvedTileCache.clear()
  protocolRegistered = false
}
