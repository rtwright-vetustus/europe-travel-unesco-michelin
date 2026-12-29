import { sleep } from './http.mjs'

const BASE = 'https://api.anakin.io/v1'
const MAX_RATE_LIMIT_RETRIES = 3

function isRateLimited(status, message) {
  return status === 429 || /too many requests/i.test(message || '')
}

async function waitForRetry(response, attempt) {
  const retryAfter = Number(response?.headers?.get?.('retry-after'))
  const waitMs = Number.isFinite(retryAfter) && retryAfter >= 0
    ? retryAfter * 1000
    : 1500 * (attempt + 1)
  await sleep(waitMs)
}

function headers(apiKey) {
  const next = { 'Content-Type': 'application/json' }
  if (apiKey) next['X-API-Key'] = apiKey
  return next
}

async function readBody(response) {
  const text = await response.text()
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { message: text }
  }
}

function errorMessage(body, fallback) {
  return body?.error?.message || body?.message || body?.error || fallback
}

function unwrapWireData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload
  const inner = payload.data
  if (
    inner &&
    typeof inner === 'object' &&
    (payload.status === 'ok' || payload.meta || Array.isArray(payload.files))
  ) {
    return inner
  }
  return payload
}

async function pollJob(jobId, apiKey) {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const response = await fetch(`${BASE}/wire/jobs/${jobId}`, {
      headers: apiKey ? { 'X-API-Key': apiKey } : {},
    })
    const body = await readBody(response)
    const message = errorMessage(body, `Anakin job poll failed with HTTP ${response.status}`)
    if (!response.ok) {
      if (isRateLimited(response.status, message)) {
        await waitForRetry(response, 0)
        continue
      }
      throw new Error(message)
    }
    if (body.status === 'completed') return unwrapWireData(body.data ?? body)
    if (body.status === 'failed') {
      throw new Error(errorMessage(body, 'Anakin job failed'))
    }
    await sleep(Number(body.retry_after_ms) || 2000)
  }
  throw new Error('Anakin job timed out')
}

async function postWire(url, apiKey, payload) {
  let lastError = new Error('Anakin request failed')
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    const response = await fetch(url, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify(payload),
    })
    const body = await readBody(response)
    const message = errorMessage(body, `Anakin request failed with HTTP ${response.status}`)
    if (response.ok) return { response, body }
    lastError = new Error(message)
    lastError.status = response.status
    if (isRateLimited(response.status, message) && attempt < MAX_RATE_LIMIT_RETRIES) {
      await waitForRetry(response, attempt)
      continue
    }
    throw lastError
  }
  throw lastError
}

export async function runWireAction({ actionId, params, apiKey }) {
  if (apiKey) {
    const { body } = await postWire(`${BASE}/wire/task`, apiKey, { action_id: actionId, params })
    if (body.job_id) return pollJob(body.job_id, apiKey)
    if (body.status === 'completed') return unwrapWireData(body.data ?? body)
    if (body.data) return unwrapWireData(body.data)
    return unwrapWireData(body)
  }

  try {
    const { body } = await postWire(`${BASE}/wire-run`, '', { action_id: actionId, params })
    if (body.status === 'failed') {
      throw new Error(errorMessage(body, 'Anakin wire-run failed'))
    }
    return unwrapWireData(body.data ?? body)
  } catch (error) {
    if (error?.status === 402) {
      throw new Error(
        'Anakin needs an API key for this request. Set ANAKIN_API_KEY in .env, then restart the app.',
      )
    }
    throw error
  }
}
