import { join } from 'node:path'
import {
  WIKI_UA,
  chunk,
  ensureDir,
  fetchWithRetry,
  fileExists,
  readJson,
  sleep,
  writeJson,
} from './http.mjs'

function metaValue(ext, key) {
  const raw = ext?.[key]?.value
  if (!raw) return ''
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isPermittedCommonsLicense(license) {
  const value = String(license ?? '').trim()
  if (!value) return false
  if (/\b(nc|nd)\b|non-?commercial|no-?derivatives|all rights reserved|fair use|copyrighted/i.test(value)) {
    return false
  }
  return /^(public domain|pd\b|cc0|cc[- ]by(\s|$|-)|cc[- ]by-sa|fal\b|gfdl|attribution)/i.test(value)
}

export async function loadCommons({ rawDir, refresh, files }) {
  await ensureDir(rawDir)
  const cachePath = join(rawDir, 'images.json')
  if (!refresh && (await fileExists(cachePath))) {
    return readJson(cachePath)
  }

  const unique = [...new Set(files.filter(Boolean))]
  const byFile = {}
  for (const group of chunk(unique, 20)) {
    const titles = group.map((name) => (name.startsWith('File:') ? name : `File:${name}`))
    const url = new URL('https://commons.wikimedia.org/w/api.php')
    url.searchParams.set('action', 'query')
    url.searchParams.set('titles', titles.join('|'))
    url.searchParams.set('prop', 'imageinfo')
    url.searchParams.set('iiprop', 'url|extmetadata')
    url.searchParams.set('iiurlwidth', '960')
    url.searchParams.set('format', 'json')
    const response = await fetchWithRetry(url, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
    })
    const json = await response.json()
    for (const page of Object.values(json.query?.pages ?? {})) {
      if (!page?.title || page.missing !== undefined) continue
      const info = page.imageinfo?.[0]
      if (!info) continue
      const fileName = page.title.replace(/^File:/, '')
      const ext = info.extmetadata ?? {}
      const license = metaValue(ext, 'LicenseShortName') || metaValue(ext, 'License') || ''
      if (!isPermittedCommonsLicense(license)) continue
      byFile[fileName] = {
        thumbUrl: info.thumburl || info.url,
        fileUrl: info.descriptionurl || info.url,
        author: metaValue(ext, 'Artist') || metaValue(ext, 'Credit') || 'Wikimedia Commons contributor',
        license,
        licenseUrl: metaValue(ext, 'LicenseUrl') || null,
      }
    }
    await sleep(250)
  }

  const payload = {
    retrievedAt: new Date().toISOString(),
    license: 'Per-file Wikimedia Commons license',
    source: 'https://commons.wikimedia.org',
    byFile,
  }
  await writeJson(cachePath, payload)
  return payload
}
