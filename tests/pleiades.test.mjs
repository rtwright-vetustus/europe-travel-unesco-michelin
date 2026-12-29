import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { WIKI_UA } from '../scripts/sources/http.mjs'
import {
  COORD_MISMATCH_KM,
  PLEIADES_DUMP_URL,
  ensurePleiadesDump,
  haversineKm,
  joinPleiadesRow,
  loadPleiadesIndex,
  normalizePleiadesId,
  parsePleiadesGraphStream,
} from '../scripts/sources/pleiades.mjs'

function buildSyntheticDump() {
  const extraPlaces = Array.from({ length: 7 }, (_, index) => {
    const id = String(580100 + index)
    return {
      id,
      uri: `https://pleiades.stoa.org/places/${id}`,
      title: `Deme ${index + 1}`,
      placeTypes: ['settlement'],
      reprPoint: [23.75 + index * 0.01, 37.98],
      features: [],
      names: [{ romanized: `Deme ${index + 1}`, attested: '' }],
      connectsWith: [],
    }
  })

  return {
    '@context': {
      '@graph': 'decoy-inside-context',
      nested: { note: 'escaped "quote" and \\ backslash and } brace' },
    },
    version: 2,
    '@graph': [
      {
        id: '579885',
        uri: 'https://pleiades.stoa.org/places/579885',
        title: 'Athenae',
        placeTypes: ['settlement', 'polis', 'settlement', ''],
        reprPoint: [23.726268, 37.972454],
        features: [],
        provenance: 'Bulky metadata that must not be stored in the compact index',
        names: [
          { romanized: 'Athenae', attested: 'Ἀθῆναι' },
          { romanized: 'Athens', attested: 'Athens' },
          { romanized: '  Athenae  ', attested: null },
          { romanized: 'Athenai', attested: 'Ἀθῆναι' },
        ],
        connectsWith: [
          'https://pleiades.stoa.org/places/579888',
          'http://pleiades.stoa.org/places/580062/',
          '579920',
          'https://pleiades.stoa.org/places/579885',
          'https://pleiades.stoa.org/places/999999',
          ...extraPlaces.map((place) => place.uri),
        ],
      },
      {
        id: '579888',
        uri: 'https://pleiades.stoa.org/places/579888',
        title: 'Attica',
        placeTypes: ['region'],
        reprPoint: [23.85, 38.05],
        features: [],
        names: [{ romanized: 'Attica', attested: 'Ἀττική' }],
        connectsWith: ['https://pleiades.stoa.org/places/579885'],
      },
      {
        id: '580062',
        uri: 'https://pleiades.stoa.org/places/580062',
        title: 'Piraeus',
        placeTypes: ['port', 'settlement'],
        reprPoint: [23.646, 37.943],
        features: [],
        names: [{ romanized: 'Piraeus', attested: 'Πειραιεύς' }],
        connectsWith: [],
      },
      {
        id: '579920',
        uri: 'https://pleiades.stoa.org/places/579920',
        title: 'Eleusis',
        placeTypes: ['sanctuary', 'settlement'],
        reprPoint: [23.537, 38.041],
        features: [],
        names: [{ romanized: 'Eleusis', attested: 'Ἐλευσίς' }],
        connectsWith: [],
      },
      {
        id: '433032',
        uri: 'https://pleiades.stoa.org/places/433032',
        title: 'Pompeii',
        placeTypes: ['settlement', 'urban'],
        reprPoint: [14.486944, 40.75],
        features: [],
        names: [
          { romanized: 'Pompeii', attested: 'Pompeii' },
          { romanized: 'Pompei', attested: '' },
        ],
        connectsWith: ['https://pleiades.stoa.org/places/432873'],
      },
      {
        id: '432873',
        uri: 'https://pleiades.stoa.org/places/432873',
        title: 'Herculaneum',
        placeTypes: ['settlement'],
        reprPoint: [14.348, 40.806],
        features: [],
        names: [{ romanized: 'Herculaneum', attested: 'Herculaneum' }],
        connectsWith: ['433032'],
      },
      {
        id: '777001',
        uri: 'https://pleiades.stoa.org/places/777001',
        title: 'Unlocated Sanctuary',
        placeTypes: ['sanctuary'],
        reprPoint: null,
        features: [],
        names: [{ romanized: 'Sanctuarium', attested: '' }],
        connectsWith: [],
      },
      {
        id: '777002',
        uri: 'https://pleiades.stoa.org/places/777002',
        title: 'Invalid ReprPoint Place',
        placeTypes: ['fort'],
        reprPoint: [null, 41.9],
        features: [],
        names: [],
        connectsWith: [],
      },
      ...extraPlaces,
    ],
  }
}

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'pleiades-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('exports expected constants and normalizes Pleiades IDs', () => {
  assert.equal(
    PLEIADES_DUMP_URL,
    'https://atlantides.org/downloads/pleiades/json/pleiades-places-latest.json.gz',
  )
  assert.equal(COORD_MISMATCH_KM, 25)

  assert.equal(normalizePleiadesId('579885'), '579885')
  assert.equal(normalizePleiadesId('  433032  '), '433032')
  assert.equal(normalizePleiadesId(579885), '579885')
  assert.equal(normalizePleiadesId('https://pleiades.stoa.org/places/579885'), '579885')
  assert.equal(normalizePleiadesId('http://pleiades.stoa.org/places/579885/#this'), '579885')
  assert.equal(normalizePleiadesId({ uri: 'https://pleiades.stoa.org/places/433032' }), '433032')
  assert.equal(normalizePleiadesId('Q43332'), null)
  assert.equal(normalizePleiadesId(''), null)
  assert.equal(normalizePleiadesId(null), null)
})

test('parsePleiadesGraphStream parses @graph cleanly across tiny UTF-8 chunk boundaries', async () => {
  const dump = buildSyntheticDump()
  const raw = Buffer.from(JSON.stringify(dump), 'utf8')

  for (const chunkSize of [1, 3, 7, 64]) {
    const slices = []
    for (let offset = 0; offset < raw.length; offset += chunkSize) {
      slices.push(raw.subarray(offset, offset + chunkSize))
    }
    const parsed = []
    await parsePleiadesGraphStream(Readable.from(slices), (place) => {
      parsed.push(place)
    })
    assert.equal(parsed.length, dump['@graph'].length)
    assert.equal(parsed[0].id, '579885')
    assert.equal(parsed[0].names[0].attested, 'Ἀθῆναι')
    assert.equal(parsed[4].id, '433032')
  }
})

test('parsePleiadesGraphStream rejects missing @graph and truncated streams', async () => {
  await assert.rejects(
    parsePleiadesGraphStream(Readable.from([Buffer.from('{"@context":{}}')]), () => {}),
    /missing top-level "@graph"/,
  )
  await assert.rejects(
    parsePleiadesGraphStream(
      Readable.from([Buffer.from('{"@graph":[{"id":"1","title":"Truncated"')]),
      () => {},
    ),
    /Unexpected end/,
  )
})

test('loadPleiadesIndex builds compact cache from gzipped dump and resolves names, reprPoint, and connectsWith', async () => {
  await withTempDir(async (cacheDir) => {
    const dump = buildSyntheticDump()
    const gzPath = join(cacheDir, 'pleiades-places-latest.json.gz')
    await writeFile(gzPath, gzipSync(Buffer.from(JSON.stringify(dump), 'utf8')))

    const index = await loadPleiadesIndex({ cacheDir })
    assert.ok(index instanceof Map)
    assert.equal(index.size, dump['@graph'].length)

    const athens = index.get('579885')
    assert.deepEqual(athens, {
      id: '579885',
      title: 'Athenae',
      names: ['Athenae', 'Ἀθῆναι', 'Athens', 'Athenai'],
      placeTypes: ['settlement', 'polis'],
      reprPoint: [23.726268, 37.972454],
      connectsWith: [
        'Attica',
        'Piraeus',
        'Eleusis',
        'Deme 1',
        'Deme 2',
        'Deme 3',
        'Deme 4',
        'Deme 5',
      ],
    })
    assert.equal(athens.connectsWith.length, 8)

    const pompeii = index.get('433032')
    assert.deepEqual(pompeii.connectsWith, ['Herculaneum'])
    assert.deepEqual(pompeii.reprPoint, [14.486944, 40.75])

    assert.equal(index.get('777001').reprPoint, null)
    assert.equal(index.get('777002').reprPoint, null)

    const compactPath = join(cacheDir, 'pleiades-index.json')
    const compactRaw = JSON.parse(await readFile(compactPath, 'utf8'))
    assert.equal(compactRaw.count, dump['@graph'].length)
    assert.equal(compactRaw.byId['579885'].provenance, undefined)
    assert.equal(compactRaw.byId['579885'].features, undefined)
    assert.ok(Array.isArray(compactRaw.byId['579885'].connectsWithIds))

    // Subsequent loads read directly from pleiades-index.json without touching the .gz dump.
    await unlink(gzPath)
    const cachedIndex = await loadPleiadesIndex({ cacheDir })
    assert.deepEqual(cachedIndex.get('579885'), athens)
    assert.deepEqual(cachedIndex.get('433032'), pompeii)
  })
})

test('loadPleiadesIndex also supports an existing unpacked pleiades-places-latest.json', async () => {
  await withTempDir(async (cacheDir) => {
    const dump = buildSyntheticDump()
    await writeFile(
      join(cacheDir, 'pleiades-places-latest.json'),
      JSON.stringify(dump),
      'utf8',
    )
    const index = await loadPleiadesIndex({ cacheDir })
    assert.equal(index.get('433032')?.title, 'Pompeii')
    assert.deepEqual(index.get('433032')?.connectsWith, ['Herculaneum'])
  })
})

test('ensurePleiadesDump streams download, sends WIKI_UA, honours 429 Retry-After, caches, and unpacks', async () => {
  await withTempDir(async (cacheDir) => {
    const dump = buildSyntheticDump()
    const gzipped = gzipSync(Buffer.from(JSON.stringify(dump), 'utf8'))

    const calls = []
    const sleeps = []
    const fetchImpl = async (url, options) => {
      calls.push({ url, headers: options?.headers })
      if (calls.length === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'Retry-After': '2' }),
          body: { cancel: async () => {} },
        }
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'application/gzip' }),
        body: Readable.toWeb(Readable.from([gzipped.subarray(0, 60), gzipped.subarray(60)])),
      }
    }
    const sleepImpl = async (ms) => {
      sleeps.push(ms)
    }

    const first = await ensurePleiadesDump({ cacheDir, fetchImpl, sleepImpl })
    assert.equal(first.downloaded, true)
    assert.equal(first.unpacked, false)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].headers['User-Agent'], WIKI_UA)
    assert.deepEqual(sleeps, [2000])

    // Cached call should not hit network.
    const second = await ensurePleiadesDump({ cacheDir, fetchImpl, sleepImpl })
    assert.equal(second.downloaded, false)
    assert.equal(calls.length, 2)

    // Unpack option streams gunzip to pleiades-places-latest.json.
    const third = await ensurePleiadesDump({ cacheDir, unpack: true, fetchImpl, sleepImpl })
    assert.equal(third.downloaded, false)
    assert.equal(third.unpacked, true)
    const unpackedJson = JSON.parse(await readFile(third.jsonPath, 'utf8'))
    assert.equal(unpackedJson['@graph'][0].id, '579885')

    // Per-site API requests are rejected before hitting network.
    await assert.rejects(
      ensurePleiadesDump({
        cacheDir,
        refresh: true,
        url: 'https://pleiades.stoa.org/places/579885/json',
        fetchImpl,
        sleepImpl,
      }),
      /Refusing per-site Pleiades API request/,
    )
    assert.equal(calls.length, 2)
  })
})

test('haversineKm computes accurate great-circle distances', () => {
  assert.equal(haversineKm(37.972454, 23.726268, 37.972454, 23.726268), 0)
  // 1 degree of latitude is ~111.195 km.
  assert.ok(Math.abs(haversineKm(0, 0, 1, 0) - 111.195) < 0.01)
  // Athens to Pompeii is ~850 km.
  const athensToPompeii = haversineKm(37.972454, 23.726268, 40.75, 14.486944)
  assert.ok(athensToPompeii > 840 && athensToPompeii < 870)
  // Antipodal points never return NaN.
  assert.ok(Math.abs(haversineKm(0, 0, 0, 180) - Math.PI * 6371) < 0.01)
  assert.ok(Number.isNaN(haversineKm(NaN, 0, 0, 0)))
})

test('joinPleiadesRow keeps Wikidata coords, returns null mismatch within 25 km, and flags >25 km mismatches', async () => {
  await withTempDir(async (cacheDir) => {
    const dump = buildSyntheticDump()
    await writeFile(
      join(cacheDir, 'pleiades-places-latest.json.gz'),
      gzipSync(Buffer.from(JSON.stringify(dump), 'utf8')),
    )
    const index = await loadPleiadesIndex({ cacheDir })

    // Close match (~0.2 km apart) -> no mismatch, Wikidata coordinates preserved.
    const athensRow = {
      id: 'Q1524',
      name: 'Ancient Athens',
      lat: 37.9715,
      lon: 23.7257,
      pleiadesId: ' 579885 ',
    }
    const closeResult = joinPleiadesRow(athensRow, index)
    assert.equal(athensRow.lat, 37.9715)
    assert.equal(athensRow.lon, 23.7257)
    assert.equal(closeResult.mismatch, null)
    assert.deepEqual(closeResult.pleiades, {
      id: '579885',
      title: 'Athenae',
      names: ['Athenae', 'Ἀθῆναι', 'Athens', 'Athenai'],
      placeTypes: ['settlement', 'polis'],
      reprPoint: [23.726268, 37.972454],
      connectsWith: [
        'Attica',
        'Piraeus',
        'Eleusis',
        'Deme 1',
        'Deme 2',
        'Deme 3',
        'Deme 4',
        'Deme 5',
      ],
      coordMismatchKm: null,
    })

    // Distant mismatch (~35.6 km north of Pompeii reprPoint) -> flags mismatch and preserves Wikidata coords.
    const shiftedPompeiiRow = {
      id: 'Q43332',
      name: 'Pompeii',
      lat: 41.07,
      lon: 14.486944,
      pleiadesId: 'https://pleiades.stoa.org/places/433032',
    }
    const mismatchResult = joinPleiadesRow(shiftedPompeiiRow, index)
    assert.equal(shiftedPompeiiRow.lat, 41.07)
    assert.equal(shiftedPompeiiRow.lon, 14.486944)
    assert.ok(mismatchResult.mismatch !== null)
    assert.equal(mismatchResult.mismatch.id, 'Q43332')
    assert.equal(mismatchResult.mismatch.name, 'Pompeii')
    assert.equal(mismatchResult.mismatch.pleiadesId, '433032')
    assert.deepEqual(mismatchResult.mismatch.wikidataCoord, [14.486944, 41.07])
    assert.deepEqual(mismatchResult.mismatch.pleiadesReprPoint, [14.486944, 40.75])
    assert.ok(mismatchResult.mismatch.distanceKm > 35 && mismatchResult.mismatch.distanceKm < 36)
    assert.equal(mismatchResult.pleiades.coordMismatchKm, mismatchResult.mismatch.distanceKm)

    // Custom threshold suppresses the same mismatch.
    const relaxedResult = joinPleiadesRow(shiftedPompeiiRow, index, { mismatchThresholdKm: 50 })
    assert.equal(relaxedResult.mismatch, null)
    assert.equal(relaxedResult.pleiades.coordMismatchKm, null)

    // Entry with null reprPoint joins cleanly with no mismatch.
    const unlocatedResult = joinPleiadesRow(
      { id: 'Q1', name: 'Sanctuary', lat: 40, lon: 20, pleiadesId: '777001' },
      index,
    )
    assert.equal(unlocatedResult.mismatch, null)
    assert.equal(unlocatedResult.pleiades.reprPoint, null)
    assert.equal(unlocatedResult.pleiades.coordMismatchKm, null)

    // Missing / unknown Pleiades ID returns nulls.
    assert.deepEqual(
      joinPleiadesRow({ id: 'Q2', name: 'Unknown', lat: 40, lon: 20, pleiadesId: '123456' }, index),
      { pleiades: null, mismatch: null },
    )
    assert.deepEqual(
      joinPleiadesRow({ id: 'Q3', name: 'No ID', lat: 40, lon: 20, pleiadesId: null }, index),
      { pleiades: null, mismatch: null },
    )

    // Mutating returned arrays does not mutate the cached index.
    closeResult.pleiades.names.push('Mutated')
    closeResult.pleiades.reprPoint[0] = 0
    assert.deepEqual(index.get('579885').names, ['Athenae', 'Ἀθῆναι', 'Athens', 'Athenai'])
    assert.deepEqual(index.get('579885').reprPoint, [23.726268, 37.972454])

    // Plain object index is also supported by joinPleiadesRow.
    const plainIndex = Object.fromEntries(index.entries())
    const plainResult = joinPleiadesRow(athensRow, plainIndex)
    assert.equal(plainResult.pleiades?.title, 'Athenae')
    assert.equal(plainResult.mismatch, null)
  })
})

test('loadPleiadesIndex with refresh: true re-downloads and rebuilds compact cache', async () => {
  await withTempDir(async (cacheDir) => {
    const initial = buildSyntheticDump()
    await writeFile(
      join(cacheDir, 'pleiades-places-latest.json.gz'),
      gzipSync(Buffer.from(JSON.stringify(initial), 'utf8')),
    )
    const first = await loadPleiadesIndex({ cacheDir })
    assert.equal(first.get('579885')?.title, 'Athenae')

    const updated = {
      '@graph': [
        {
          id: '579885',
          title: 'Athenae (Updated)',
          placeTypes: ['polis'],
          reprPoint: [23.726268, 37.972454],
          names: [{ romanized: 'Athenae', attested: 'Ἀθῆναι' }],
          connectsWith: [],
        },
      ],
    }
    const updatedGz = gzipSync(Buffer.from(JSON.stringify(updated), 'utf8'))
    let fetchCount = 0
    const fetchImpl = async () => {
      fetchCount += 1
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: Readable.toWeb(Readable.from([updatedGz])),
      }
    }

    const refreshed = await loadPleiadesIndex({ cacheDir, refresh: true, fetchImpl })
    assert.equal(fetchCount, 1)
    assert.equal(refreshed.size, 1)
    assert.equal(refreshed.get('579885')?.title, 'Athenae (Updated)')

    // Non-retryable 404 fails immediately without retries.
    let notFoundCalls = 0
    await assert.rejects(
      ensurePleiadesDump({
        cacheDir,
        refresh: true,
        fetchImpl: async () => {
          notFoundCalls += 1
          return { ok: false, status: 404, headers: new Headers(), body: { cancel: async () => {} } }
        },
        sleepImpl: async () => {},
      }),
      /HTTP 404/,
    )
    assert.equal(notFoundCalls, 1)
  })
})

test('parsePleiadesGraphStream handles empty @graph and streams thousands of places cleanly', async () => {
  const emptyParsed = []
  await parsePleiadesGraphStream(
    Readable.from([Buffer.from('{"@context":{},"@graph":[]}')]),
    (place) => emptyParsed.push(place),
  )
  assert.deepEqual(emptyParsed, [])

  const bulkyFeatures = Array.from({ length: 10 }, (_, i) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [12.5 + i * 0.001, 41.9] },
    properties: { description: 'x'.repeat(200) },
  }))
  const total = 2000
  const chunks = ['{"@graph":[']
  for (let i = 1; i <= total; i += 1) {
    if (i > 1) chunks.push(',')
    chunks.push(
      JSON.stringify({
        id: String(100000 + i),
        title: `Place ${i}`,
        placeTypes: ['settlement'],
        reprPoint: [12.5, 41.9],
        features: bulkyFeatures,
        names: [{ romanized: `Place ${i}`, attested: '' }],
        connectsWith: i > 1 ? [`https://pleiades.stoa.org/places/${100000 + i - 1}`] : [],
      }),
    )
  }
  chunks.push(']}')

  let count = 0
  await parsePleiadesGraphStream(Readable.from(chunks), () => {
    count += 1
  })
  assert.equal(count, total)
})
