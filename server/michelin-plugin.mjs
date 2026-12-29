import { createMichelinHandler } from './michelin-handler.mjs'

export function michelinApiPlugin(optionsOrKey = {}) {
  const options = typeof optionsOrKey === 'string' ? { apiKey: optionsOrKey } : optionsOrKey
  const { apiKey = '', env = process.env, store = null } = options
  const devHandle = createMichelinHandler({ apiKey, env, store, allowLocalDev: true })
  // Preview mirrors hosted public production: fail closed unless private auth is configured and supplied.
  const previewHandle = createMichelinHandler({ apiKey, env, store, allowLocalDev: false })

  return {
    name: 'michelin-api',
    configureServer(server) {
      server.middlewares.use(devHandle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(previewHandle)
    },
  }
}
