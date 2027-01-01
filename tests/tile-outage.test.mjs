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
const TILE_HOST = '*://tiles.openfreemap.org/*'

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
  const userDataDir = `/tmp/wright-tile-outage-${port}`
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

const MAP_STATE = `JSON.stringify((() => {
  const map = document.querySelector('.map-canvas')?.heritageMap
  const notice = document.querySelector('.map-provider-notice')?.innerText || ''
  if (!map) return { ready: false, rendered: 0, notice, sources: [], background: '' }
  const layers = ['site-clusters', 'site-points', 'site-cluster-count', 'park-clusters', 'park-points']
    .filter((id) => map.getLayer(id))
  const rendered = layers.length ? map.queryRenderedFeatures({ layers }).length : 0
  const style = map.getStyle() || { sources: {}, layers: [] }
  const backgroundPaint = style.layers?.find((layer) => layer.type === 'background')?.paint?.['background-color']
  return {
    ready: Boolean(map.getSource('sites') && map.getLayer('site-clusters')),
    rendered,
    notice,
    sources: Object.keys(style.sources || {}),
    background: typeof backgroundPaint === 'string' ? backgroundPaint : '',
    zoom: map.getZoom(),
    styleLabel: document.querySelector('.layers summary')?.textContent || '',
  }
})())`

async function mapState(session) {
  const raw = await session.evaluate(MAP_STATE)
  return typeof raw === 'string' ? JSON.parse(raw) : raw
}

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

test('a tile-host outage keeps markers on a plain background and the banner clears after recovery', { timeout: 180000 }, async (t) => {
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

  await session.send('Network.setBlockedURLs', { urls: [TILE_HOST] })
  await session.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` })
  await waitFor(
    () => session.evaluate(`document.readyState === 'complete' && !!document.querySelector('.maplibregl-canvas')`),
    30000,
    'map canvas',
  )

  const outage = await waitFor(async () => {
    const state = await mapState(session)
    return state?.rendered > 0 && /street map is temporarily unavailable/i.test(state.notice) ? state : null
  }, 45000, 'markers and outage banner')
  assert.ok(outage.rendered > 0, 'markers should appear while the tile host is blocked')
  assert.equal(outage.sources.includes('openmaptiles'), false, 'the street map style should be replaced by a plain background')
  assert.match(outage.notice, /street map is temporarily unavailable/i)
  assert.doesNotMatch(outage.notice, /remain active|switch styles/i)

  await session.send('Network.setBlockedURLs', { urls: [] })
  const recovered = await waitFor(async () => {
    const state = await mapState(session)
    return state?.sources.includes('openmaptiles') && !state.notice && state.rendered > 0 ? state : null
  }, 45000, 'map recovery after the host is unblocked')
  assert.ok(recovered.rendered > 0, 'markers should stay after the street map recovers')
  assert.equal(recovered.notice, '', 'the banner should clear after the street map recovers')

  await session.send('Network.setBlockedURLs', { urls: [TILE_HOST] })
  await session.evaluate(`(() => { document.querySelector('.map-canvas')?.heritageMap?.zoomIn({ duration: 0 }); return true })()`)
  const lingeringSetup = await waitFor(async () => {
    const state = await mapState(session)
    return /street map is temporarily unavailable/i.test(state?.notice || '') ? state : null
  }, 45000, 'banner after tiles fail on zoom')
  assert.match(lingeringSetup.notice, /street map is temporarily unavailable/i)

  await session.send('Network.setBlockedURLs', { urls: [] })
  const bannerCleared = await waitFor(async () => {
    const state = await mapState(session)
    return state && !state.notice ? state : null
  }, 45000, 'banner clear while the map stays still')
  assert.equal(bannerCleared.notice, '', 'the banner should clear without a zoom or style switch')

  await switchStyle(session, 'Terrain')
  const terrain = await waitFor(async () => {
    const state = await mapState(session)
    return state?.rendered > 0 && state.styleLabel.includes('Terrain') ? state : null
  }, 30000, 'Terrain markers')
  assert.ok(terrain.rendered > 0, 'markers should stay after a style switch')
})
