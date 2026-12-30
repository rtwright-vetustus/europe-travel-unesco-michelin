import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function headerMap(init) {
  const headers = new Map()
  if (init) {
    for (const [key, value] of Object.entries(init)) headers.set(key.toLowerCase(), value)
  }
  return {
    get(name) {
      return headers.get(String(name).toLowerCase()) ?? null
    },
  }
}

class FakeResponse {
  constructor(body = '', init = {}) {
    this.body = body
    this.status = init.status ?? 200
    this.ok = this.status >= 200 && this.status < 300
    this.type = init.type ?? 'basic'
    this.headers = headerMap(init.headers)
  }
  clone() {
    return new FakeResponse(this.body, {
      status: this.status,
      type: this.type,
      headers: { 'cache-control': this.headers.get('cache-control') || '' },
    })
  }
}

function requestKey(request) {
  return typeof request === 'string' ? request : request.url
}

async function loadWorker(cacheImpl) {
  const source = await readFile(path.join(root, 'public', 'sw.js'), 'utf8')
  const listeners = new Map()
  const context = {
    URL,
    Response: FakeResponse,
    Headers,
    setTimeout,
    clearTimeout,
    Promise,
    fetch: cacheImpl.fetch,
    caches: cacheImpl.caches,
    self: {
      location: { origin: 'https://vetustus.com' },
      skipWaiting() {},
      clients: { claim: async () => {} },
      addEventListener(type, handler) {
        listeners.set(type, handler)
      },
    },
  }
  context.self.caches = cacheImpl.caches
  vm.createContext(context)
  vm.runInContext(source, context)
  return listeners
}

function dispatchFetch(listeners, request) {
  let responded
  const pending = []
  listeners.get('fetch')({
    request,
    respondWith(value) {
      responded = Promise.resolve(value)
    },
    waitUntil(value) {
      pending.push(Promise.resolve(value))
    },
  })
  return { responded, pending }
}

function memoryCaches(options = {}) {
  const stores = new Map()
  const puts = []
  function store(name) {
    if (!stores.has(name)) stores.set(name, new Map())
    return stores.get(name)
  }
  return {
    puts,
    stores,
    caches: {
      async open(name) {
        if (options.open === 'reject') throw new Error('open failed')
        if (options.open === 'hang') return new Promise(() => {})
        return {
          async match(request) {
            if (options.match === 'reject') throw new Error('match failed')
            if (options.match === 'hang') return new Promise(() => {})
            return store(name).get(requestKey(request)) || undefined
          },
          async put(request, response) {
            puts.push(requestKey(request))
            if (options.put === 'reject') throw new DOMException('quota', 'QuotaExceededError')
            if (options.put === 'hang') return new Promise(() => {})
            store(name).set(requestKey(request), response)
          },
          async delete(request) {
            store(name).delete(requestKey(request))
            return true
          },
          async keys() {
            return [...store(name).keys()].map((url) => ({ url }))
          },
        }
      },
      async keys() {
        return [...stores.keys()]
      },
      async delete(name) {
        return stores.delete(name)
      },
    },
  }
}

const tileRequest = {
  method: 'GET',
  url: 'https://tiles.mapterhorn.com/10/495/384.webp',
  mode: 'cors',
  headers: headerMap(),
  signal: { aborted: false },
}

test('a rejected cache.put still returns the downloaded tile', async () => {
  const memory = memoryCaches({ put: 'reject' })
  memory.caches.open = memory.caches.open.bind(memory)
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => new FakeResponse('tile-bytes', { status: 200 }),
  })
  const { responded } = dispatchFetch(listeners, tileRequest)
  const response = await responded
  assert.equal(response.status, 200)
  assert.equal(response.body, 'tile-bytes')
})

test('a cache.put that never resolves still returns the downloaded tile', async () => {
  const memory = memoryCaches({ put: 'hang' })
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => new FakeResponse('tile-bytes', { status: 200 }),
  })
  const started = Date.now()
  const { responded } = dispatchFetch(listeners, tileRequest)
  const response = await responded
  assert.equal(response.body, 'tile-bytes')
  assert.ok(Date.now() - started < 400)
})

test('cache.match and caches.open failures fall through to the network', async () => {
  for (const mode of ['reject', 'hang']) {
    const memory = memoryCaches({ match: mode, open: mode === 'hang' ? 'ok' : 'ok' })
    if (mode === 'reject') {
      // match rejects inside an opened cache
    }
    const listeners = await loadWorker({
      caches: memory.caches,
      fetch: async () => new FakeResponse(`network-${mode}`, { status: 200 }),
    })
    const { responded } = dispatchFetch(listeners, tileRequest)
    const response = await responded
    assert.equal(response.body, `network-${mode}`)
  }

  const openReject = memoryCaches({ open: 'reject' })
  const rejectListeners = await loadWorker({
    caches: openReject.caches,
    fetch: async () => new FakeResponse('opened-network', { status: 200 }),
  })
  assert.equal((await dispatchFetch(rejectListeners, tileRequest).responded).body, 'opened-network')

  const openHang = memoryCaches({ open: 'hang' })
  const hangListeners = await loadWorker({
    caches: openHang.caches,
    fetch: async () => new FakeResponse('open-hang-network', { status: 200 }),
  })
  const started = Date.now()
  assert.equal((await dispatchFetch(hangListeners, tileRequest).responded).body, 'open-hang-network')
  assert.ok(Date.now() - started < 2000)
})

test('navigation, hashed assets, and public data survive a rejected cache write', async () => {
  const memory = memoryCaches({ put: 'reject' })
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async (request) => {
      const url = typeof request === 'string' ? request : request.url
      return new FakeResponse(`body:${url}`, { status: 200 })
    },
  })

  const navigation = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/?site=381',
    mode: 'navigate',
    headers: headerMap(),
  }).responded
  assert.equal(navigation.body, 'body:https://vetustus.com/?site=381')

  const asset = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/assets/index-test.js',
    mode: 'cors',
    headers: headerMap(),
  }).responded
  assert.equal(asset.body, 'body:https://vetustus.com/assets/index-test.js')

  const data = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/data/sites.core.json',
    mode: 'cors',
    headers: headerMap(),
  }).responded
  assert.equal(data.body, 'body:https://vetustus.com/data/sites.core.json')
})

test('a stalled cache.put does not block navigation, assets, or public data', async () => {
  const memory = memoryCaches({ put: 'hang' })
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async (request) => {
      const url = typeof request === 'string' ? request : request.url
      return new FakeResponse(`body:${url}`, { status: 200 })
    },
  })
  const started = Date.now()
  const navigation = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/',
    mode: 'navigate',
    headers: headerMap(),
  }).responded
  const asset = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/assets/app.js',
    mode: 'cors',
    headers: headerMap(),
  }).responded
  const data = await dispatchFetch(listeners, {
    method: 'GET',
    url: 'https://vetustus.com/data/sites.core.json',
    mode: 'cors',
    headers: headerMap(),
  }).responded
  assert.equal(navigation.body, 'body:https://vetustus.com/')
  assert.equal(asset.body, 'body:https://vetustus.com/assets/app.js')
  assert.equal(data.body, 'body:https://vetustus.com/data/sites.core.json')
  assert.ok(Date.now() - started < 400)
})

test('hashed assets and public data fall through when cache reads reject or hang', async () => {
  for (const mode of ['reject', 'hang']) {
    for (const fault of ['match', 'open']) {
      const memory = memoryCaches({ [fault]: mode })
      const listeners = await loadWorker({
        caches: memory.caches,
        fetch: async (request) => {
          const url = typeof request === 'string' ? request : request.url
          return new FakeResponse(`body:${url}`, { status: 200 })
        },
      })
      const started = Date.now()
      const asset = await dispatchFetch(listeners, {
        method: 'GET',
        url: 'https://vetustus.com/assets/app.js',
        mode: 'cors',
        headers: headerMap(),
      }).responded
      const data = await dispatchFetch(listeners, {
        method: 'GET',
        url: 'https://vetustus.com/data/sites.core.json',
        mode: 'cors',
        headers: headerMap(),
      }).responded
      assert.equal(asset.body, 'body:https://vetustus.com/assets/app.js')
      assert.equal(data.body, 'body:https://vetustus.com/data/sites.core.json')
      assert.ok(Date.now() - started < 2500)
    }
  }
})

test('stalled cache writes stop after the pending-write limit', async () => {
  const memory = memoryCaches({ put: 'hang' })
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => new FakeResponse('tile-bytes', { status: 200 }),
  })
  const pendingCounts = []
  for (let i = 0; i < 16; i += 1) {
    const request = {
      ...tileRequest,
      url: `https://tiles.mapterhorn.com/10/${490 + i}/384.webp`,
    }
    const dispatched = dispatchFetch(listeners, request)
    const response = await dispatched.responded
    assert.equal(response.body, 'tile-bytes')
    pendingCounts.push(dispatched.pending.length)
  }
  assert.deepEqual(pendingCounts.slice(0, 12), Array(12).fill(1))
  assert.deepEqual(pendingCounts.slice(12), Array(4).fill(0))
})

test('after the first cache read timeout, later tiles skip Cache Storage', async () => {
  const memory = memoryCaches({ match: 'hang' })
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => new FakeResponse('after-timeout', { status: 200 }),
  })
  const firstStarted = Date.now()
  assert.equal((await dispatchFetch(listeners, tileRequest).responded).body, 'after-timeout')
  assert.ok(Date.now() - firstStarted >= 700)
  const secondStarted = Date.now()
  const second = await dispatchFetch(listeners, {
    ...tileRequest,
    url: 'https://tiles.mapterhorn.com/10/496/384.webp',
  }).responded
  assert.equal(second.body, 'after-timeout')
  assert.ok(Date.now() - secondStarted < 400)
})

test('opaque tile responses are returned and not written to the cache', async () => {
  const memory = memoryCaches()
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => new FakeResponse('', { status: 0, type: 'opaque' }),
  })
  const response = await dispatchFetch(listeners, tileRequest).responded
  assert.equal(response.type, 'opaque')
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(memory.puts.length, 0)
})
