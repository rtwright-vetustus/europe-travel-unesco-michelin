import { createRoadsHandler } from './roads-handler.mjs'

export function roadsApiPlugin(options = {}) {
  const { env = process.env, store = null } = options
  const devHandle = createRoadsHandler({ env, store, allowLocalDev: true })
  const previewHandle = createRoadsHandler({ env, store, allowLocalDev: false })

  return {
    name: 'roads-api',
    configureServer(server) {
      server.middlewares.use(devHandle)
    },
    configurePreviewServer(server) {
      server.middlewares.use(previewHandle)
    },
  }
}
