import { readdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import {
  findExposedViteSecrets,
  findRestrictedPublicPaths,
  isRestrictedPublicPath,
} from './server/boundary.mjs'
import { michelinApiPlugin } from './server/michelin-plugin.mjs'
import { parksApiPlugin } from './server/parks-plugin.mjs'
import { roadsApiPlugin } from './server/roads-plugin.mjs'
import { gravelApiPlugin } from './server/gravel-plugin.mjs'
import { personalApiPlugin } from './server/personal-plugin.mjs'

async function collectPrecacheUrls(dir: string, baseDir = dir): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const urls: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const rel = relative(baseDir, full).replaceAll('\\', '/')
    if (entry.isDirectory()) {
      urls.push(...(await collectPrecacheUrls(full, baseDir)))
      continue
    }
    if (isRestrictedPublicPath(rel)) continue
    if (rel === 'sw.js' || rel === 'offline-shell-manifest.json') continue
    if (/\.(html|js|mjs|css|woff2?|svg|png|webmanifest|json|geojson)$/i.test(rel)) {
      urls.push(`/${rel}`)
    }
  }
  return urls.sort()
}

function offlineAppShellManifestPlugin(): Plugin {
  let rootDir = process.cwd()
  let outDir = 'dist'

  return {
    name: 'offline-app-shell-manifest',
    configResolved(config) {
      rootDir = config.root
      outDir = config.build.outDir
    },
    async closeBundle() {
      const distPath = join(rootDir, outDir)
      const assets = await collectPrecacheUrls(distPath)
      const shell = assets.filter((url) => !url.startsWith('/data/'))
      const publicData = assets.filter((url) => url.startsWith('/data/'))
      const manifest = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        shell: Array.from(new Set(['/', '/index.html', ...shell])),
        publicData,
      }
      await writeFile(
        join(distPath, 'offline-shell-manifest.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
      )
    },
  }
}

function publicBoundaryGuardPlugin(env: Record<string, string | undefined>): Plugin {
  let rootDir = process.cwd()
  let outDir = 'dist'

  async function verifyPublicBoundary(dir: string, label: string) {
    const restricted = await findRestrictedPublicPaths(dir)
    if (restricted.length > 0) {
      throw new Error(
        `Public boundary check failed: restricted files found in ${label}: ${restricted.join(', ')}. ` +
        'Protected Planet, MICHELIN caches, large .pmtiles archives, and raw/private files must not be placed in public/ or dist/.',
      )
    }
  }

  return {
    name: 'public-boundary-guard',
    configResolved(config) {
      rootDir = config.root
      outDir = config.build.outDir
    },
    async buildStart() {
      const exposed = findExposedViteSecrets(env)
      if (exposed.length > 0) {
        throw new Error(
          `Refusing build: server-side secrets must not use the VITE_ prefix (${exposed.join(', ')}).`,
        )
      }
      await verifyPublicBoundary(join(rootDir, 'public'), 'public/')
    },
    async closeBundle() {
      await verifyPublicBoundary(join(rootDir, outDir), `${outDir}/`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const serverEnv = { ...env, ...process.env }
  const apiKey = serverEnv.ANAKIN_API_KEY || ''
  const europeanaKey = serverEnv.EUROPEANA_API_KEY || ''
  return {
    plugins: [
      react(),
      publicBoundaryGuardPlugin(serverEnv),
      offlineAppShellManifestPlugin(),
      michelinApiPlugin({ apiKey, env: serverEnv }),
      parksApiPlugin({ europeanaKey, env: serverEnv }),
      roadsApiPlugin({ env: serverEnv }),
      gravelApiPlugin({ env: serverEnv }),
      personalApiPlugin({ env: serverEnv }),
    ],
  }
})
