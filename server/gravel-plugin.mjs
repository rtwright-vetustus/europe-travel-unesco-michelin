import { createGravelHandler } from './gravel-handler.mjs'

export function gravelApiPlugin(options = {}) {
  const { env = process.env, store = null } = options
  const devHandle = createGravelHandler({ env, store, allowLocalDev: true })
  const previewHandle = createGravelHandler({ env, store, allowLocalDev: false })

  return {
    name: 'gravel-api',
    configureServer(server) {
      server.middlewares.use(devHandle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(previewHandle)
    },
  }
}
