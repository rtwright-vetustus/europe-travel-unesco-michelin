import { createAuthHandler } from './auth-handler.mjs'
import { createRoutingHandler } from './routing-handler.mjs'
import { createTripsHandler } from './trips-handler.mjs'

export function personalApiPlugin(options = {}) {
  const { env = process.env, store = null } = options
  const authHandle = createAuthHandler({ env, store })
  const tripsHandle = createTripsHandler({ env, store })
  const routingHandle = createRoutingHandler({ env, store })

  function mount(server) {
    server.middlewares.use(authHandle)
    server.middlewares.use(tripsHandle)
    server.middlewares.use(routingHandle)
  }

  return {
    name: 'personal-api',
    configureServer(server) {
      mount(server)
    },
    configurePreviewServer(server) {
      mount(server)
    },
  }
}
