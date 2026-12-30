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
    // Long limits are shortened so lifecycle and stall tests stay fast.
    setTimeout: (run, ms) => setTimeout(run, ms > 800 ? (cacheImpl.longMs ?? 1500) : ms),
    clearTimeout,
    Promise,
    fetch: cacheImpl.fetch,
    caches: cacheImpl.caches,
    self: {
      location: { origin: 'https://vetustus.com' },
      skipWaiting() {
        listeners.skipped = true
      },
      clients: {
        claim: async () => {
          listeners.claimed = true
        },
      },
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
  const stats = { active: 0, maxActive: 0, keyScans: 0 }
  const hang = () => new Promise(() => {})
  function store(name) {
    if (!stores.has(name)) stores.set(name, new Map())
    return stores.get(name)
  }
  return {
    puts,
    stores,
    stats,
    store,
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
            stats.active += 1
            stats.maxActive = Math.max(stats.maxActive, stats.active)
            if (options.putDelay) await new Promise((resolve) => setTimeout(resolve, options.putDelay))
            stats.active -= 1
            store(name).set(requestKey(request), response)
          },
          async delete(request) {
            store(name).delete(requestKey(request))
            return true
          },
          async keys() {
            stats.keyScans += 1
            return [...store(name).keys()].map((url) => ({ url }))
          },
        }
      },
      async keys() {
        if (options.keys === 'hang') return hang()
        if (options.keys === 'reject') throw new Error('keys failed')
        return [...stores.keys()]
      },
      async delete(name) {
        if (options.delete === 'hang') return hang()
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

const SHELL = 'wtg-shell-v1'
const ASSETS = 'wtg-public-assets-v1'
const tile = (i) => ({ ...tileRequest, url: `https://tiles.mapterhorn.com/12/${i}/384.webp` })
const local = (pathname, mode = 'cors') => ({
  method: 'GET',
  url: `https://vetustus.com${pathname}`,
  mode,
  headers: headerMap(),
})
const offline = async () => {
  throw new TypeError('Failed to fetch')
}

async function fetchAndSettle(listeners, request) {
  const { responded, pending } = dispatchFetch(listeners, request)
  const response = await responded
  await Promise.all(pending)
  return response
}

function dispatchLifecycle(listeners, type) {
  let done
  listeners.get(type)({ waitUntil: (value) => (done = value) })
  return done
}

test('a burst of tiles is queued and every tile is saved', async () => {
  const memory = memoryCaches({ putDelay: 2 })
  const listeners = await loadWorker({ caches: memory.caches, fetch: async () => new FakeResponse('t') })
  await Promise.all(Array.from({ length: 200 }, (_, i) => fetchAndSettle(listeners, tile(i))))
  assert.equal(memory.store(ASSETS).size, 200)
  assert.equal(memory.stats.maxActive, 8)
})

test('the write queue is bounded and makes room for app shell files', async () => {
  const memory = memoryCaches({ put: 'hang' })
  const listeners = await loadWorker({
    caches: memory.caches,
    longMs: 300,
    fetch: async () => new FakeResponse('t'),
  })
  const events = []
  for (let i = 0; i < 450; i += 1) {
    const event = dispatchFetch(listeners, tile(i))
    await event.responded
    events.push(event)
  }
  assert.equal(events.filter((event) => event.pending.length).length, 408)
  const shell = dispatchFetch(listeners, local('/data/sites.core.json'))
  await shell.responded
  assert.equal(shell.pending.length, 1)

  // Stalled writes are abandoned and later writes are skipped for a while.
  await Promise.all([...events, shell].flatMap((event) => event.pending))
  const later = dispatchFetch(listeners, tile(999))
  assert.equal((await later.responded).body, 't')
  assert.equal(later.pending.length, 0)
})

test('offline fallbacks and writes ignore the read bypass', async () => {
  const faults = { match: 'hang' }
  const memory = memoryCaches(faults)
  let online = true
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async () => (online ? new FakeResponse('network') : offline()),
  })
  await fetchAndSettle(listeners, tile(1))
  assert.equal(memory.store(ASSETS).get(tile(1).url).body, 'network')
  await fetchAndSettle(listeners, tile(2))
  assert.equal(memory.store(ASSETS).get(tile(2).url).body, 'network', 'writes continue during the bypass')

  faults.match = 'ok'
  online = false
  memory.store(SHELL).set('/index.html', new FakeResponse('shell'))
  memory.store(SHELL).set('/assets/app.js', new FakeResponse('app'))
  memory.store(SHELL).set('/data/sites.core.json', new FakeResponse('data'))
  assert.equal((await fetchAndSettle(listeners, tile(1))).body, 'network')
  assert.equal((await fetchAndSettle(listeners, local('/', 'navigate'))).body, 'shell')
  assert.equal((await fetchAndSettle(listeners, local('/assets/app.js'))).body, 'app')
  assert.equal((await fetchAndSettle(listeners, local('/data/sites.core.json'))).body, 'data')
  await assert.rejects(fetchAndSettle(listeners, tile(3)), /Failed to fetch/)
})

test('an offline load waits for a slow cache read', async () => {
  const memory = memoryCaches()
  memory.store(SHELL).set('/index.html', new FakeResponse('shell'))
  const open = memory.caches.open
  memory.caches.open = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return open(name)
  }
  const listeners = await loadWorker({ caches: memory.caches, fetch: offline })
  assert.equal((await fetchAndSettle(listeners, local('/', 'navigate'))).body, 'shell')
})

test('trimming is batched and keeps the style, tile index, sprites, and fonts', async () => {
  const memory = memoryCaches()
  const store = memory.store(ASSETS)
  const kept = [
    'https://tiles.openfreemap.org/styles/liberty',
    'https://tiles.openfreemap.org/planet',
    'https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.png',
    'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf',
  ]
  for (const url of kept) store.set(url, new FakeResponse('meta'))
  for (let i = 0; i < 1600; i += 1) store.set(tile(i).url, new FakeResponse('old'))
  const listeners = await loadWorker({ caches: memory.caches, fetch: async () => new FakeResponse('new') })
  for (let i = 0; i < 150; i += 1) await fetchAndSettle(listeners, tile(5000 + i))
  assert.equal(memory.stats.keyScans, 2)
  assert.ok(store.size <= 1500)
  for (const url of kept) assert.ok(store.has(url), url)
  assert.equal(store.has(tile(0).url), false)
  assert.ok(store.has(tile(5149).url))
})

test('site photos load with CORS so they can be cached for offline use', async () => {
  const memory = memoryCaches()
  const photo = { ...tileRequest, mode: 'no-cors', url: 'https://thumb.wikimedia.org/a.jpg?utm_source=x' }
  let online = true
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async (input, init) => {
      if (!online) return offline()
      return init?.mode === 'cors' && input === 'https://thumb.wikimedia.org/a.jpg'
        ? new FakeResponse('photo', { type: 'cors' })
        : new FakeResponse('', { status: 0, type: 'opaque' })
    },
  })
  assert.equal((await fetchAndSettle(listeners, photo)).body, 'photo')
  online = false
  assert.equal((await fetchAndSettle(listeners, photo)).body, 'photo')
})

test('opaque responses are returned but not stored, and older ones still serve images', async () => {
  const memory = memoryCaches()
  const opaque = new FakeResponse('', { status: 0, type: 'opaque' })
  const photo = { ...tileRequest, mode: 'no-cors', url: 'https://upload.wikimedia.org/b.jpg' }
  const listeners = await loadWorker({
    caches: memory.caches,
    fetch: async (input) => (typeof input === 'string' ? offline() : opaque),
  })
  assert.equal((await fetchAndSettle(listeners, photo)).type, 'opaque')
  assert.equal(memory.puts.length, 0)
  memory.store(ASSETS).set(photo.url, opaque)
  const offlineListeners = await loadWorker({ caches: memory.caches, fetch: offline })
  assert.equal(await fetchAndSettle(offlineListeners, photo), opaque)
})

test('install and activate finish when Cache Storage fails or stalls', async () => {
  for (const faults of [{ open: 'hang' }, { open: 'reject' }, { put: 'hang' }, { keys: 'hang' }, { keys: 'reject' }, { delete: 'hang' }]) {
    const memory = memoryCaches(faults)
    memory.store('old-cache')
    const listeners = await loadWorker({
      caches: memory.caches,
      longMs: 50,
      fetch: async () => new FakeResponse('shell'),
    })
    await dispatchLifecycle(listeners, 'install')
    assert.equal(listeners.skipped, true)
    await dispatchLifecycle(listeners, 'activate')
    assert.equal(listeners.claimed, true)
  }
})

test('activation keeps the existing v1 caches', async () => {
  const memory = memoryCaches()
  memory.store(SHELL).set('/index.html', new FakeResponse('shell'))
  memory.store(ASSETS).set(tileRequest.url, new FakeResponse('tile'))
  const listeners = await loadWorker({ caches: memory.caches, fetch: offline })
  await dispatchLifecycle(listeners, 'activate')
  assert.deepEqual([...memory.stores.keys()], [SHELL, ASSETS])
  assert.equal((await fetchAndSettle(listeners, tileRequest)).body, 'tile')
})
