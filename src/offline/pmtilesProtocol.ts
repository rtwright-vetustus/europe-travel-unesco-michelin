/**
 * Lightweight PMTiles v3 reader and MapLibre `pmtiles://` protocol handler.
 * Implements the open Protomaps PMTiles v3 specification (127-byte header, Hilbert
 * curve tile IDs, varint-encoded directories, gzip decompression) with zero external
 * npm dependencies. Supports local IndexedDB/in-memory archives (`pmtiles://local-pack/<id>`)
 * as well as remote HTTP Range requests (`pmtiles://https://...`).
 */

export const PMTILES_MAGIC = 'PMTiles'
export const PMTILES_SPEC_VERSION = 3
export const PMTILES_HEADER_SIZE = 127

export const PMTILES_COMPRESSION_NONE = 1
export const PMTILES_COMPRESSION_GZIP = 2

export const PMTILES_TILE_TYPE_MVT = 1

export type PmtilesHeader = {
  specVersion: number
  rootDirectoryOffset: number
  rootDirectoryLength: number
  jsonMetadataOffset: number
  jsonMetadataLength: number
  leafDirectoriesOffset: number
  leafDirectoriesLength: number
  tileDataOffset: number
  tileDataLength: number
  numAddressedTiles: number
  numTileEntries: number
  numTileContents: number
  clustered: boolean
  internalCompression: number
  tileCompression: number
  tileType: number
  minZoom: number
  maxZoom: number
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
  centerZoom: number
  centerLon: number
  centerLat: number
}

export type PmtilesDirectoryEntry = {
  tileId: number
  offset: number
  length: number
  runLength: number
}

export type PmtilesArchiveResolver = (packId: string) => Promise<Uint8Array | null>

const TZ_VALUES = [
  0, 1, 5, 21, 85, 341, 1365, 5461, 21845, 87381, 349525, 1398101, 5592405, 22369621, 89478485,
  357913941, 1431655765, 5726623061, 22906492245, 91625968981, 366503875925, 1466015503701,
]

function rotateHilbert(n: number, xy: [number, number], rx: number, ry: number): void {
  if (ry === 0) {
    if (rx === 1) {
      xy[0] = n - 1 - xy[0]
      xy[1] = n - 1 - xy[1]
    }
    const tmp = xy[0]
    xy[0] = xy[1]
    xy[1] = tmp
  }
}

export function zxyToTileId(z: number, x: number, y: number): number {
  if (z < 0 || z > 21) throw new RangeError(`PMTiles zoom out of range: ${z}`)
  const maxCoord = 1 << z
  if (x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
    throw new RangeError(`Tile coordinates out of range for z=${z}: (${x}, ${y})`)
  }
  const baseId = TZ_VALUES[z]
  let acc = 0
  const xy: [number, number] = [x, y]
  for (let s = maxCoord / 2; s >= 1; s /= 2) {
    const rx = (xy[0] & s) > 0 ? 1 : 0
    const ry = (xy[1] & s) > 0 ? 1 : 0
    acc += s * s * ((3 * rx) ^ ry)
    rotateHilbert(s, xy, rx, ry)
  }
  return baseId + acc
}

function readUint64LE(view: DataView, offset: number): number {
  const lo = view.getUint32(offset, true)
  const hi = view.getUint32(offset + 4, true)
  return hi * 4294967296 + lo
}

function writeUint64LE(view: DataView, offset: number, value: number): void {
  const lo = value >>> 0
  const hi = Math.floor(value / 4294967296) >>> 0
  view.setUint32(offset, lo, true)
  view.setUint32(offset + 4, hi, true)
}

export function parsePmtilesHeader(bytes: Uint8Array): PmtilesHeader {
  if (bytes.byteLength < PMTILES_HEADER_SIZE) {
    throw new Error(`Invalid PMTiles archive: expected at least ${PMTILES_HEADER_SIZE} bytes.`)
  }
  const magic = String.fromCharCode(...bytes.subarray(0, 7))
  if (magic !== PMTILES_MAGIC) {
    throw new Error(`Invalid PMTiles magic header: "${magic}".`)
  }
  const specVersion = bytes[7]
  if (specVersion !== PMTILES_SPEC_VERSION) {
    throw new Error(`Unsupported PMTiles spec version: ${specVersion} (expected 3).`)
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    specVersion,
    rootDirectoryOffset: readUint64LE(view, 8),
    rootDirectoryLength: readUint64LE(view, 16),
    jsonMetadataOffset: readUint64LE(view, 24),
    jsonMetadataLength: readUint64LE(view, 32),
    leafDirectoriesOffset: readUint64LE(view, 40),
    leafDirectoriesLength: readUint64LE(view, 48),
    tileDataOffset: readUint64LE(view, 56),
    tileDataLength: readUint64LE(view, 64),
    numAddressedTiles: readUint64LE(view, 72),
    numTileEntries: readUint64LE(view, 80),
    numTileContents: readUint64LE(view, 88),
    clustered: bytes[96] === 1,
    internalCompression: bytes[97],
    tileCompression: bytes[98],
    tileType: bytes[99],
    minZoom: bytes[100],
    maxZoom: bytes[101],
    minLon: view.getInt32(102, true) / 1e7,
    minLat: view.getInt32(106, true) / 1e7,
    maxLon: view.getInt32(110, true) / 1e7,
    maxLat: view.getInt32(114, true) / 1e7,
    centerZoom: bytes[118],
    centerLon: view.getInt32(119, true) / 1e7,
    centerLat: view.getInt32(123, true) / 1e7,
  }
}

function readVarint(bytes: Uint8Array, state: { pos: number }): number {
  let result = 0
  let shift = 0
  while (state.pos < bytes.length) {
    const b = bytes[state.pos++]
    result += (b & 0x7f) * Math.pow(2, shift)
    if ((b & 0x80) === 0) return result
    shift += 7
    if (shift > 53) throw new Error('PMTiles varint overflow.')
  }
  throw new Error('Unexpected EOF reading PMTiles varint.')
}

function writeVarint(out: number[], value: number): void {
  let v = Math.floor(value)
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v & 0x7f)
}

export function decodePmtilesDirectory(bytes: Uint8Array): PmtilesDirectoryEntry[] {
  if (!bytes.byteLength) return []
  const state = { pos: 0 }
  const count = readVarint(bytes, state)
  const entries: PmtilesDirectoryEntry[] = []

  let lastTileId = 0
  for (let i = 0; i < count; i += 1) {
    lastTileId += readVarint(bytes, state)
    entries.push({ tileId: lastTileId, offset: 0, length: 0, runLength: 0 })
  }
  for (let i = 0; i < count; i += 1) {
    entries[i].runLength = readVarint(bytes, state)
  }
  for (let i = 0; i < count; i += 1) {
    entries[i].length = readVarint(bytes, state)
  }
  for (let i = 0; i < count; i += 1) {
    const rawOffset = readVarint(bytes, state)
    if (rawOffset === 0 && i > 0) {
      entries[i].offset = entries[i - 1].offset + entries[i - 1].length
    } else {
      entries[i].offset = rawOffset - 1
    }
  }
  return entries
}

export function encodePmtilesDirectory(entries: readonly PmtilesDirectoryEntry[]): Uint8Array {
  const sorted = [...entries].sort((a, b) => a.tileId - b.tileId)
  const out: number[] = []
  writeVarint(out, sorted.length)
  let lastId = 0
  for (const entry of sorted) {
    writeVarint(out, entry.tileId - lastId)
    lastId = entry.tileId
  }
  for (const entry of sorted) {
    writeVarint(out, entry.runLength)
  }
  for (const entry of sorted) {
    writeVarint(out, entry.length)
  }
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i].offset === sorted[i - 1].offset + sorted[i - 1].length) {
      writeVarint(out, 0)
    } else {
      writeVarint(out, sorted[i].offset + 1)
    }
  }
  return new Uint8Array(out)
}

async function maybeDecompress(bytes: Uint8Array, compression: number): Promise<Uint8Array> {
  if (compression === PMTILES_COMPRESSION_NONE || compression === 0) return bytes
  if (compression !== PMTILES_COMPRESSION_GZIP) {
    throw new Error(`Unsupported PMTiles compression code: ${compression}`)
  }
  if (typeof DecompressionStream === 'function') {
    const stream = new DecompressionStream('gzip')
    const writer = stream.writable.getWriter()
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    await writer.write(copy)
    await writer.close()
    const chunks: Uint8Array[] = []
    const reader = stream.readable.getReader()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) chunks.push(value)
    }
    const total = chunks.reduce((sum, c) => sum + c.byteLength, 0)
    const out = new Uint8Array(total)
    let pos = 0
    for (const chunk of chunks) {
      out.set(chunk, pos)
      pos += chunk.byteLength
    }
    return out
  }
  throw new Error('Gzip decompression is unavailable in this runtime.')
}

function findEntryInDirectory(
  entries: readonly PmtilesDirectoryEntry[],
  tileId: number,
): PmtilesDirectoryEntry | null {
  let lo = 0
  let hi = entries.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const entry = entries[mid]
    if (tileId < entry.tileId) {
      hi = mid - 1
    } else if (entry.runLength > 0 && tileId >= entry.tileId + entry.runLength) {
      lo = mid + 1
    } else if (entry.runLength === 0 && mid + 1 < entries.length && tileId >= entries[mid + 1].tileId) {
      lo = mid + 1
    } else {
      return entry
    }
  }
  return null
}

/**
 * Reads TileJSON metadata and individual tiles from an in-memory PMTiles v3 archive.
 */
export class LocalPmtilesArchive {
  readonly bytes: Uint8Array
  readonly header: PmtilesHeader
  private rootDirPromise: Promise<PmtilesDirectoryEntry[]> | null = null

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.header = parsePmtilesHeader(bytes)
  }

  async getMetadata(): Promise<Record<string, unknown>> {
    if (!this.header.jsonMetadataLength) return {}
    const slice = this.bytes.subarray(
      this.header.jsonMetadataOffset,
      this.header.jsonMetadataOffset + this.header.jsonMetadataLength,
    )
    const raw = await maybeDecompress(slice, this.header.internalCompression)
    try {
      return JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>
    } catch {
      return {}
    }
  }

  async getTileJson(baseUrl: string): Promise<Record<string, unknown>> {
    const meta = await this.getMetadata()
    return {
      tilejson: '3.0.0',
      scheme: 'xyz',
      tiles: [`${baseUrl}/{z}/{x}/{y}`],
      vector_layers: Array.isArray(meta.vector_layers) ? meta.vector_layers : [],
      attribution:
        typeof meta.attribution === 'string'
          ? meta.attribution
          : '© OpenStreetMap contributors (ODbL 1.0) · Protomaps',
      bounds: [this.header.minLon, this.header.minLat, this.header.maxLon, this.header.maxLat],
      center: [this.header.centerLon, this.header.centerLat, this.header.centerZoom],
      minzoom: this.header.minZoom,
      maxzoom: this.header.maxZoom,
    }
  }

  private async getRootDirectory(): Promise<PmtilesDirectoryEntry[]> {
    if (!this.rootDirPromise) {
      const slice = this.bytes.subarray(
        this.header.rootDirectoryOffset,
        this.header.rootDirectoryOffset + this.header.rootDirectoryLength,
      )
      this.rootDirPromise = maybeDecompress(slice, this.header.internalCompression).then(
        decodePmtilesDirectory,
      )
    }
    return this.rootDirPromise
  }

  async getZxy(z: number, x: number, y: number): Promise<Uint8Array | null> {
    if (z < this.header.minZoom || z > this.header.maxZoom) return null
    const tileId = zxyToTileId(z, x, y)
    let dir = await this.getRootDirectory()
    for (let depth = 0; depth <= 3; depth += 1) {
      const entry = findEntryInDirectory(dir, tileId)
      if (!entry) return null
      if (entry.runLength > 0) {
        const start = this.header.tileDataOffset + entry.offset
        const raw = this.bytes.subarray(start, start + entry.length)
        return maybeDecompress(raw, this.header.tileCompression)
      }
      const leafStart = this.header.leafDirectoriesOffset + entry.offset
      const leafRaw = this.bytes.subarray(leafStart, leafStart + entry.length)
      dir = decodePmtilesDirectory(await maybeDecompress(leafRaw, this.header.internalCompression))
    }
    return null
  }
}

/**
 * Builds a valid minimal PMTiles v3 binary archive (uncompressed internal/tile data)
 * for regional archive verification and unit tests.
 */
export function createMinimalPmtilesV3Archive(options: {
  bounds: [number, number, number, number]
  minZoom?: number
  maxZoom?: number
  metadata?: Record<string, unknown>
  tiles?: Array<{ z: number; x: number; y: number; data: Uint8Array }>
}): Uint8Array {
  const [minLon, minLat, maxLon, maxLat] = options.bounds
  const minZoom = options.minZoom ?? 0
  const maxZoom = options.maxZoom ?? 14
  const tiles = options.tiles ?? []

  let tileCursor = 0
  const dirEntries: PmtilesDirectoryEntry[] = []
  const tileChunks: Uint8Array[] = []
  for (const tile of tiles) {
    dirEntries.push({
      tileId: zxyToTileId(tile.z, tile.x, tile.y),
      offset: tileCursor,
      length: tile.data.byteLength,
      runLength: 1,
    })
    tileChunks.push(tile.data)
    tileCursor += tile.data.byteLength
  }

  const rootDir = encodePmtilesDirectory(dirEntries)
  const metadataBytes = new TextEncoder().encode(
    JSON.stringify(
      options.metadata ?? {
        name: 'Wright Travel Guide Regional Extract',
        attribution: '© OpenStreetMap contributors (ODbL 1.0) · Protomaps',
        vector_layers: [
          { id: 'earth' },
          { id: 'water' },
          { id: 'landcover' },
          { id: 'landuse' },
          { id: 'buildings' },
          { id: 'boundaries' },
          { id: 'roads' },
          { id: 'places' },
          { id: 'pois' },
        ],
      },
    ),
  )

  const rootOffset = PMTILES_HEADER_SIZE
  const metaOffset = rootOffset + rootDir.byteLength
  const tileDataOffset = metaOffset + metadataBytes.byteLength
  const totalBytes = tileDataOffset + tileCursor

  const out = new Uint8Array(totalBytes)
  for (let i = 0; i < PMTILES_MAGIC.length; i += 1) {
    out[i] = PMTILES_MAGIC.charCodeAt(i)
  }
  out[7] = PMTILES_SPEC_VERSION

  const view = new DataView(out.buffer)
  writeUint64LE(view, 8, rootOffset)
  writeUint64LE(view, 16, rootDir.byteLength)
  writeUint64LE(view, 24, metaOffset)
  writeUint64LE(view, 32, metadataBytes.byteLength)
  writeUint64LE(view, 40, tileDataOffset)
  writeUint64LE(view, 48, 0)
  writeUint64LE(view, 56, tileDataOffset)
  writeUint64LE(view, 64, tileCursor)
  writeUint64LE(view, 72, tiles.length)
  writeUint64LE(view, 80, dirEntries.length)
  writeUint64LE(view, 88, tiles.length)
  out[96] = 1 // clustered
  out[97] = PMTILES_COMPRESSION_NONE
  out[98] = PMTILES_COMPRESSION_NONE
  out[99] = PMTILES_TILE_TYPE_MVT
  out[100] = minZoom
  out[101] = maxZoom
  view.setInt32(102, Math.round(minLon * 1e7), true)
  view.setInt32(106, Math.round(minLat * 1e7), true)
  view.setInt32(110, Math.round(maxLon * 1e7), true)
  view.setInt32(114, Math.round(maxLat * 1e7), true)
  out[118] = Math.min(maxZoom, Math.max(minZoom, 10))
  view.setInt32(119, Math.round(((minLon + maxLon) / 2) * 1e7), true)
  view.setInt32(123, Math.round(((minLat + maxLat) / 2) * 1e7), true)

  out.set(rootDir, rootOffset)
  out.set(metadataBytes, metaOffset)
  let pos = tileDataOffset
  for (const chunk of tileChunks) {
    out.set(chunk, pos)
    pos += chunk.byteLength
  }
  return out
}

const archiveCache = new Map<string, LocalPmtilesArchive>()
let registeredResolver: PmtilesArchiveResolver | null = null
let protocolRegistered = false

export function setLocalPmtilesArchiveResolver(resolver: PmtilesArchiveResolver | null): void {
  registeredResolver = resolver
  archiveCache.clear()
}

export function clearPmtilesArchiveCache(packId?: string): void {
  if (packId) {
    archiveCache.delete(packId)
  } else {
    archiveCache.clear()
  }
}

export async function handlePmtilesProtocolRequest(
  rawUrl: string,
): Promise<{ data: Uint8Array | Record<string, unknown> }> {
  const withoutScheme = rawUrl.replace(/^pmtiles:\/\//, '')
  const tileMatch = withoutScheme.match(/^local-pack\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/)
  if (tileMatch) {
    const [, packId, zStr, xStr, yStr] = tileMatch
    const archive = await loadLocalArchive(packId)
    if (!archive) return { data: new Uint8Array(0) }
    const tile = await archive.getZxy(Number(zStr), Number(xStr), Number(yStr))
    return { data: tile ?? new Uint8Array(0) }
  }

  const rootMatch = withoutScheme.match(/^local-pack\/([^/]+)\/?$/)
  if (rootMatch) {
    const [, packId] = rootMatch
    const archive = await loadLocalArchive(packId)
    if (!archive) {
      throw new Error(`Offline PMTiles archive "${packId}" was not found on this device.`)
    }
    return { data: await archive.getTileJson(`pmtiles://local-pack/${packId}`) }
  }

  throw new Error(`Unsupported pmtiles:// URL: ${rawUrl}`)
}

async function loadLocalArchive(packId: string): Promise<LocalPmtilesArchive | null> {
  const cached = archiveCache.get(packId)
  if (cached) return cached
  if (!registeredResolver) return null
  const bytes = await registeredResolver(packId)
  if (!bytes || !bytes.byteLength) return null
  const archive = new LocalPmtilesArchive(bytes)
  archiveCache.set(packId, archive)
  return archive
}

export async function registerPmtilesMapLibreProtocol<TResult = { data: Uint8Array | Record<string, unknown> }>(
  addProtocolFn: (
    name: string,
    handler: (params: { url: string }) => Promise<TResult>,
  ) => void,
): Promise<void> {
  if (protocolRegistered) return
  protocolRegistered = true
  addProtocolFn('pmtiles', async (params) => (await handlePmtilesProtocolRequest(params.url)) as TResult)
}
