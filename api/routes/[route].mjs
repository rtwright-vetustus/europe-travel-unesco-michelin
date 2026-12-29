import { sendJson } from '../../server/boundary.mjs'
import { createRoutingHandler } from '../../server/routing-handler.mjs'

function normalizeRequest(req, prefix) {
  const rawUrl = String(req.url || '')
  if (rawUrl.startsWith(prefix)) return req
  const route = Array.isArray(req.query?.route) ? req.query.route.join('/') : String(req.query?.route || '')
  if (!route) return req
  const queryIdx = rawUrl.indexOf('?')
  const search = queryIdx >= 0 ? rawUrl.slice(queryIdx) : ''
  return Object.assign(Object.create(req), { url: `${prefix}${route}${search}` })
}

export function createVercelRoutesEndpoint(options = {}) {
  return async function vercelRoutesHandler(req, res) {
    const handler = createRoutingHandler({
      env: process.env,
      ...options,
    })
    const handled = await handler(normalizeRequest(req, '/api/routes/'), res)
    if (!handled) {
      sendJson(res, 404, { error: 'Unknown routes endpoint.' })
    }
  }
}

export default createVercelRoutesEndpoint()
