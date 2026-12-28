import { sleep } from './http.mjs'

const BASE = 'https://api.anakin.io/v1'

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
    if (!response.ok) {
      throw new Error(errorMessage(body, `Anakin job poll failed with HTTP ${response.status}`))
    }
    if (body.status === 'completed') return unwrapWireData(body.data ?? body)
    if (body.status === 'failed') {
      throw new Error(errorMessage(body, 'Anakin job failed'))
    }
    await sleep(Number(body.retry_after_ms) || 2000)
  }
  throw new Error('Anakin job timed out')
}

export async function runWireAction({ actionId, params, apiKey }) {
  if (apiKey) {
    const response = await fetch(`${BASE}/wire/task`, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({ action_id: actionId, params }),
    })
    const body = await readBody(response)
    if (!response.ok) {
      throw new Error(errorMessage(body, `Anakin task failed with HTTP ${response.status}`))
    }
    if (body.job_id) return pollJob(body.job_id, apiKey)
    if (body.status === 'completed') return unwrapWireData(body.data ?? body)
    if (body.data) return unwrapWireData(body.data)
    return unwrapWireData(body)
  }

  const response = await fetch(`${BASE}/wire-run`, {
    method: 'POST',
    headers: headers(''),
    body: JSON.stringify({ action_id: actionId, params }),
  })
  const body = await readBody(response)
  if (response.status === 402) {
    throw new Error(
      'Anakin needs an API key for this request. Set ANAKIN_API_KEY in .env, then restart the app.',
    )
  }
  if (!response.ok) {
    throw new Error(errorMessage(body, `Anakin wire-run failed with HTTP ${response.status}`))
  }
  if (body.status === 'failed') {
    throw new Error(errorMessage(body, 'Anakin wire-run failed'))
  }
  return unwrapWireData(body.data ?? body)
}
