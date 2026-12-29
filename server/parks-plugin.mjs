import { createParksHandler } from './parks-handler.mjs'

export function parksApiPlugin(options = {}) {
  const { europeanaKey = '', env = process.env, store = null } = options
  const devHandle = createParksHandler({ europeanaKey, env, store, allowLocalDev: true })
  // Preview mirrors hosted public production: fail closed unless private auth is configured and supplied.
  const previewHandle = createParksHandler({ europeanaKey, env, store, allowLocalDev: false })

  return {
    name: 'parks-api',
    configureServer(server) {
      server.middlewares.use(devHandle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(previewHandle)
    },
  }
}
