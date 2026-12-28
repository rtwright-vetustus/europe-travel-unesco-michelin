import { sendJson } from '../../server/boundary.mjs'
import { createParksHandler } from '../../server/parks-handler.mjs'

function normalizeRequest(req, prefix) {
  const rawUrl = String(req.url || '')
  if (rawUrl.startsWith(prefix)) return req
  const route = Array.isArray(req.query?.route) ? req.query.route.join('/') : String(req.query?.route || '')
  if (!route) return req
  const queryIdx = rawUrl.indexOf('?')
  const search = queryIdx >= 0 ? rawUrl.slice(queryIdx) : ''
  return Object.assign(Object.create(req), { url: `${prefix}${route}${search}` })
}

export function createVercelParksEndpoint(options = {}) {
  return async function vercelParksHandler(req, res) {
    const handler = createParksHandler({
      env: process.env,
      allowLocalDev: false,
      ...options,
    })
    const handled = await handler(normalizeRequest(req, '/api/parks/'), res)
    if (!handled) {
      sendJson(res, 404, { error: 'Unknown parks route.' })
    }
  }
}

export default createVercelParksEndpoint()
