import { sendJson } from '../../server/boundary.mjs'
import { createRoadsHandler } from '../../server/roads-handler.mjs'

function normalizeRequest(req, prefix) {
  const rawUrl = String(req.url || '')
  if (rawUrl.startsWith(prefix)) return req
  const route = Array.isArray(req.query?.route) ? req.query.route.join('/') : String(req.query?.route || '')
  if (!route) return req
  const queryIdx = rawUrl.indexOf('?')
  const search = queryIdx >= 0 ? rawUrl.slice(queryIdx) : ''
  return Object.assign(Object.create(req), { url: `${prefix}${route}${search}` })
}

export function createVercelRoadsEndpoint(options = {}) {
  return async function vercelRoadsHandler(req, res) {
    const handler = createRoadsHandler({
      env: process.env,
      allowLocalDev: false,
      ...options,
    })
    const handled = await handler(normalizeRequest(req, '/api/roads/'), res)
    if (!handled) {
      sendJson(res, 404, { error: 'Unknown roads route.' })
    }
  }
}

export default createVercelRoadsEndpoint()
