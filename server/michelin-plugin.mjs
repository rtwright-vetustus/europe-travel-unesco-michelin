import { createMichelinHandler } from './michelin-handler.mjs'

export function michelinApiPlugin(optionsOrKey = {}) {
  const options = typeof optionsOrKey === 'string' ? { apiKey: optionsOrKey } : optionsOrKey
  const { apiKey = '', env = process.env, store = null } = options
  const handle = createMichelinHandler({ apiKey, env, store })

  return {
    name: 'michelin-api',
    configureServer(server) {
      server.middlewares.use(handle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle)
    },
  }
}
