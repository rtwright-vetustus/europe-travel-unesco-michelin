import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { fileExists, fetchWithRetry, WIKI_UA } from './http.mjs'

const BASE = 'https://download.geonames.org/export/dump'

/** Returns one named file from a zip archive. */
export function unzipEntry(buffer, wanted) {
  let end = buffer.length - 22
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1
  if (end < 0) throw new Error('Not a zip archive.')
  const count = buffer.readUInt16LE(end + 10)
  let offset = buffer.readUInt32LE(end + 16)
  for (let i = 0; i < count; i += 1) {
    const method = buffer.readUInt16LE(offset + 10)
    const size = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)
    if (name === wanted) {
      const local = buffer.readUInt32LE(offset + 42)
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
      const data = buffer.subarray(start, start + size)
      return method === 0 ? data : inflateRawSync(data)
    }
    offset += 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32)
  }
  throw new Error(`${wanted} is missing from the archive.`)
}

async function cachedFile(dir, name) {
  const path = join(dir, name)
  if (await fileExists(path)) return readFile(path)
  const response = await fetchWithRetry(`${BASE}/${name}`, { headers: { 'User-Agent': WIKI_UA } })
  const buffer = Buffer.from(await response.arrayBuffer())
  await mkdir(dir, { recursive: true })
  await writeFile(path, buffer)
  return buffer
}

const KEPT_CODES = /^(PPL|PPLA\d?|PPLC|PPLG|PPLX|PPLL|PPLS|PPLF|PPLR|ADM\d|ADMD|ISL|ISLS|RGN|RGNE|AREA|LCTY|PEN|VAL|MTS|CST|BAY|LK|PRK|RESN|RESW)$/

export function parseGeonames(text) {
  const places = []
  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end < 0) end = text.length
    const line = text.slice(start, end)
    start = end + 1
    const cols = line.split('\t')
    if (cols.length < 15 || !KEPT_CODES.test(cols[7])) continue
    places.push({
      name: cols[1],
      ascii: cols[2],
      alternates: cols[3],
      lat: Number(cols[4]),
      lon: Number(cols[5]),
      code: cols[7],
      admin: `${cols[8]}.${cols[10]}`,
      admin2: `${cols[8]}.${cols[10]}.${cols[11]}`,
      population: Number(cols[14]) || 0,
    })
  }
  return places
}

export function downloadCountry(dir, country) {
  return cachedFile(dir, `${country.toUpperCase()}.zip`)
}

export async function loadCountryPlaces(dir, country) {
  const zip = await downloadCountry(dir, country)
  return parseGeonames(unzipEntry(zip, `${country.toUpperCase()}.txt`).toString('utf8'))
}
