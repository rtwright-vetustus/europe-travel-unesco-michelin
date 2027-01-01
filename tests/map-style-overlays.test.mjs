import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const chromePath = process.env.CHROME_PATH || 'google-chrome'

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close((error) => (error ? reject(error) : resolve(port)))
    })
    server.on('error', reject)
  })
}

async function waitFor(fn, timeout, label) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    last = await fn()
    if (last) return last
    await delay(200)
  }
  throw new Error(`Timed out waiting for ${label}${last === undefined ? '' : `: ${JSON.stringify(last)}`}`)
}

async function launchChrome(port) {
  const userDataDir = `/tmp/wright-map-style-overlays-${port}`
  await mkdir(userDataDir, { recursive: true })
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  await waitFor(async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      return res.ok
    } catch {
      return false
    }
  }, 15000, 'Chrome DevTools')
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = targets.find((item) => item.type === 'page') || targets[0]
  if (!page?.webSocketDebuggerUrl) {
    chrome.kill('SIGKILL')
    throw new Error('Chrome DevTools page target missing')
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  return {
    chrome,
    send,
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
      }
      return result.result?.value
    },
    async close() {
      ws.close()
      chrome.kill('SIGKILL')
    },
  }
}

const COUNT_MARKERS = `(() => {
  const map = document.querySelector('.map-canvas')?.heritageMap
  if (!map) return { ready: false, rendered: 0, source: 0, layers: [] }
  const layers = ['site-clusters', 'site-points', 'site-cluster-count', 'park-clusters', 'park-points']
    .filter((id) => map.getLayer(id))
  const rendered = layers.length ? map.queryRenderedFeatures({ layers }).length : 0
  const source = map.getSource('sites') ? map.querySourceFeatures('sites').length : 0
  return {
    ready: Boolean(map.getSource('sites') && map.getLayer('site-clusters')),
    rendered,
    source,
    layers,
    style: document.querySelector('.layers summary')?.textContent || '',
  }
})()`

async function switchStyle(session, label) {
  await session.evaluate(`document.querySelector('.layers summary')?.click()`)
  await delay(250)
  const clicked = await session.evaluate(`(() => {
    const button = [...document.querySelectorAll('.style-choice')]
      .find((item) => item.textContent.includes(${JSON.stringify(label)}))
    button?.click()
    return Boolean(button)
  })()`)
  assert.equal(clicked, true, `style button ${label} should exist`)
  await session.evaluate(`document.querySelector('.layers')?.removeAttribute('open')`)
}

test('style switches and a restored connection keep heritage markers on the map', { timeout: 180000 }, async (t) => {
  let chromeAvailable = true
  try {
    const probe = spawn(chromePath, ['--version'], { stdio: 'ignore' })
    const code = await new Promise((resolve) => probe.on('exit', resolve))
    chromeAvailable = code === 0
  } catch {
    chromeAvailable = false
  }
  if (!chromeAvailable) {
    t.skip('Chrome is not available')
    return
  }

  const appPort = await freePort()
  const cdpPort = await freePort()
  const vite = spawn(
    process.execPath,
    [
      path.join(root, 'node_modules/vite/bin/vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      String(appPort),
      '--strictPort',
      '--bypass-lock',
    ],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  t.after(() => {
    vite.kill('SIGKILL')
  })

  let viteLog = ''
  vite.stdout?.on('data', (chunk) => {
    viteLog += String(chunk)
  })
  vite.stderr?.on('data', (chunk) => {
    viteLog += String(chunk)
  })
  await waitFor(async () => {
    if (vite.exitCode != null) {
      throw new Error(`Vite exited before the atlas was ready: ${viteLog}`)
    }
    try {
      const res = await fetch(`http://127.0.0.1:${appPort}/`)
      return res.ok
    } catch {
      return false
    }
  }, 30000, 'Vite atlas')

  const session = await launchChrome(cdpPort)
  t.after(() => session.close())

  await session.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` })
  await waitFor(
    () => session.evaluate(`document.readyState === 'complete' && !!document.querySelector('.maplibregl-canvas')`),
    30000,
    'map canvas',
  )

  const initial = await waitFor(async () => {
    const counts = await session.evaluate(COUNT_MARKERS)
    return counts?.rendered > 0 ? counts : null
  }, 45000, 'initial heritage markers')
  assert.ok(initial.rendered > 0, 'first load should draw heritage markers')

  for (const style of ['Terrain', 'Satellite', 'Historical', 'Atlas']) {
    await switchStyle(session, style)
    const counts = await waitFor(async () => {
      const next = await session.evaluate(COUNT_MARKERS)
      return next?.rendered > 0 && next.style.includes(style) ? next : null
    }, 30000, `${style} markers`)
    assert.ok(counts.rendered > 0, `${style} should keep heritage markers`)
    assert.equal(counts.ready, true, `${style} should remount overlay layers`)
  }

  await session.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  })
  await waitFor(
    () => session.evaluate(`document.body.innerText.includes('Offline mode')`),
    15000,
    'offline mode',
  )
  const offlineCounts = await waitFor(async () => {
    const next = await session.evaluate(COUNT_MARKERS)
    return next?.rendered > 0 ? next : null
  }, 20000, 'offline markers')
  assert.ok(offlineCounts.rendered > 0, 'markers should stay after the connection drops')

  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  await waitFor(
    () => session.evaluate(`!document.body.innerText.includes('Offline mode')`),
    15000,
    'online restore',
  )
  const restored = await waitFor(async () => {
    const next = await session.evaluate(COUNT_MARKERS)
    return next?.rendered > 0 ? next : null
  }, 30000, 'markers after the connection returns')
  assert.ok(restored.rendered > 0, 'markers should stay after the connection returns')
})
