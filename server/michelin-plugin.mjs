import { createMichelinHandler } from './michelin-handler.mjs'

export function michelinApiPlugin(optionsOrKey = {}) {
  const options = typeof optionsOrKey === 'string' ? { apiKey: optionsOrKey } : optionsOrKey
  const { apiKey = '', env = process.env, store = null } = options
  const devHandle = createMichelinHandler({ apiKey, env, store, allowLocalDev: true })
  const previewHandle = createMichelinHandler({ apiKey, env, store })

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
