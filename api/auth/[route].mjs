import { sendJson } from '../../server/boundary.mjs'
import { createAuthHandler } from '../../server/auth-handler.mjs'

function normalizeRequest(req, prefix) {
  const rawUrl = String(req.url || '')
  if (rawUrl.startsWith(prefix)) return req
  const route = Array.isArray(req.query?.route) ? req.query.route.join('/') : String(req.query?.route || '')
  if (!route) return req
  const queryIdx = rawUrl.indexOf('?')
  const search = queryIdx >= 0 ? rawUrl.slice(queryIdx) : ''
  return Object.assign(Object.create(req), { url: `${prefix}${route}${search}` })
}

export function createVercelAuthEndpoint(options = {}) {
  return async function vercelAuthHandler(req, res) {
    const handler = createAuthHandler({
      env: process.env,
      ...options,
    })
    const handled = await handler(normalizeRequest(req, '/api/auth/'), res)
    if (!handled) {
      sendJson(res, 404, { error: 'Unknown auth route.' })
    }
  }
}

export default createVercelAuthEndpoint()
