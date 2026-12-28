import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { findExposedViteSecrets, findRestrictedPublicPaths } from './server/boundary.mjs'
import { michelinApiPlugin } from './server/michelin-plugin.mjs'
import { parksApiPlugin } from './server/parks-plugin.mjs'
import { personalApiPlugin } from './server/personal-plugin.mjs'

function publicBoundaryGuardPlugin(env: Record<string, string | undefined>): Plugin {
  let rootDir = process.cwd()
  let outDir = 'dist'

  async function verifyPublicBoundary(dir: string, label: string) {
    const restricted = await findRestrictedPublicPaths(dir)
    if (restricted.length > 0) {
      throw new Error(
        `Public boundary check failed: restricted files found in ${label}: ${restricted.join(', ')}. ` +
        'Protected Planet, MICHELIN caches, and raw/private files must not be placed in public/ or dist/.',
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
      michelinApiPlugin({ apiKey, env: serverEnv }),
      parksApiPlugin({ europeanaKey, env: serverEnv }),
      personalApiPlugin({ env: serverEnv }),
    ],
  }
})
