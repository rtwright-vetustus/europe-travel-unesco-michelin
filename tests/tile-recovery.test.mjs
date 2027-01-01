import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TILE_RECOVERY_PROBE_MS,
  TILE_RETRY_DELAYS_MS,
  createTileRecovery,
  isSpriteLoadFailure,
  isStyleLoadFailure,
  isTransientTileError,
  shouldCountTileFailure,
  tileErrorStatus,
} from '../src/map/tileNotice.ts'

const ajax = (status, url = 'https://tiles.mapterhorn.com/10/404/384.webp', text = '') =>
  Object.assign(new Error(`AJAXError: ${text} (${status}): ${url}`), { status, url })
const at = (x) => ({ z: 5, x, y: 10 })

function setup(extra = {}) {
  let clock = 0
  let timers = []
  const calls = { retry: [], style: 0, notice: [] }
  const recovery = createTileRecovery({
    retry: (sourceId, tiles) => {
      calls.retry.push({ sourceId, tiles })
      return true
    },
    retryStyle: () => (calls.style += 1),
    onNotice: (visible) => calls.notice.push(visible),
    now: () => clock,
    setTimer: (run, ms) => {
      const timer = { run, at: clock + ms }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => (timers = timers.filter((t) => t !== timer)),
    ...extra,
  })
  const advance = (ms) => {
    const end = clock + ms
    for (;;) {
      const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers = timers.filter((t) => t !== next)
      clock = next.at
      next.run()
    }
    clock = end
  }
  return { recovery, calls, advance }
}

test('404 is read from the status and never from tile coordinates', () => {
  const count = (error) => shouldCountTileFailure({ sourceId: 'mapterhorn-hillshade', error, styleId: 'terrain' })
  assert.equal(count(ajax(404, undefined, 'Not Found')), false)
  assert.equal(count(ajax(503)), true)
  assert.equal(count(ajax(0, undefined, 'Failed to fetch')), true)
  assert.equal(count(new Error('AJAXError:  (503): https://tiles.mapterhorn.com/10/404/404.webp')), true)
  assert.equal(count(new Error('AJAXError: Not Found (404): https://tiles.mapterhorn.com/10/1/1.webp')), false)
  assert.equal(tileErrorStatus(new Error('tile 404 not found')), null)
})

test('only network errors, throttling, and server errors are retried', () => {
  for (const status of [0, 408, 429, 500, 503]) assert.equal(isTransientTileError(ajax(status)), true)
  for (const status of [400, 403, 404]) assert.equal(isTransientTileError(ajax(status)), false)
  assert.equal(isTransientTileError(new TypeError('Failed to fetch')), true)
  assert.equal(isTransientTileError(Object.assign(new Error('aborted'), { name: 'AbortError' })), false)
})

test('every source is retried even when other tiles load first', () => {
  const { recovery, calls, advance } = setup()
  recovery.fail('mapterhorn-hillshade', at(1), ajax(503))
  recovery.fail('mapterhorn-hillshade', at(2), ajax(503))
  recovery.fail('openmaptiles', at(1), ajax(0))
  recovery.succeed('ne2_shaded', at(1))
  recovery.succeed('openmaptiles', at(9))
  advance(TILE_RETRY_DELAYS_MS[0])
  assert.deepEqual(calls.retry, [
    { sourceId: 'mapterhorn-hillshade', tiles: [at(1), at(2)] },
    { sourceId: 'openmaptiles', tiles: [at(1)] },
  ])
  recovery.succeed('mapterhorn-hillshade', at(1))
  advance(10000)
  assert.equal(calls.retry.length, 2)
  assert.deepEqual(calls.notice, [])
})

test('the notice waits for all retries and clears when the source recovers', () => {
  const { recovery, calls, advance } = setup()
  for (const delay of TILE_RETRY_DELAYS_MS) {
    recovery.fail('openmaptiles', at(1), ajax(503))
    assert.deepEqual(calls.notice, [])
    advance(delay)
  }
  assert.equal(calls.retry.length, TILE_RETRY_DELAYS_MS.length)
  recovery.fail('openmaptiles', at(1), ajax(503))
  assert.deepEqual(calls.notice, [true])
  recovery.succeed('ne2_shaded', at(1))
  assert.deepEqual(calls.notice, [true])
  recovery.succeed('openmaptiles', at(2))
  assert.deepEqual(calls.notice, [true, false])
})

test('source metadata and the style document are retried', () => {
  const styleUrl = 'https://tiles.openfreemap.org/styles/liberty'
  assert.equal(isStyleLoadFailure('', ajax(503, styleUrl), styleUrl), true)
  assert.equal(isStyleLoadFailure('', ajax(503), styleUrl), false)
  const spriteUrl = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm.json'
  assert.equal(isSpriteLoadFailure('', ajax(503, spriteUrl)), true)
  assert.equal(isSpriteLoadFailure('', ajax(404, spriteUrl)), false)
  assert.equal(isSpriteLoadFailure('', ajax(503, styleUrl)), false)
  const { recovery, calls, advance } = setup()
  recovery.failStyle(ajax(503, styleUrl))
  recovery.fail('openmaptiles', null, ajax(503))
  advance(TILE_RETRY_DELAYS_MS[0])
  assert.equal(calls.style, 1)
  assert.deepEqual(calls.retry, [{ sourceId: 'openmaptiles', tiles: null }])
})

test('a handled source gives up without the shared notice, and reset cancels retries', () => {
  const gaveUp = []
  const { recovery, calls, advance } = setup({
    onGiveUp: (sourceId) => sourceId === 'mapterhorn-terrain' && gaveUp.push(sourceId) > 0,
  })
  for (const delay of TILE_RETRY_DELAYS_MS) {
    recovery.fail('mapterhorn-terrain', at(1), ajax(503))
    advance(delay)
  }
  recovery.fail('mapterhorn-terrain', at(1), ajax(503))
  assert.deepEqual(gaveUp, ['mapterhorn-terrain'])
  assert.deepEqual(calls.notice, [])

  recovery.fail('openmaptiles', at(1), ajax(503))
  recovery.reset()
  advance(10000)
  assert.equal(calls.retry.length, TILE_RETRY_DELAYS_MS.length)
})

test('permanent tile errors need to repeat before the notice shows', () => {
  const { recovery, calls } = setup()
  recovery.fail('openmaptiles', at(1), ajax(403))
  recovery.fail('openmaptiles', at(2), ajax(403))
  assert.deepEqual(calls.notice, [])
  recovery.fail('openmaptiles', at(3), ajax(403))
  assert.deepEqual(calls.notice, [true])
})

test('a recovered source clears failed tiles even before the notice is shown', () => {
  const { recovery, calls, advance } = setup()
  recovery.fail('openmaptiles', at(1), ajax(503))
  advance(TILE_RETRY_DELAYS_MS[0])
  recovery.succeed('openmaptiles', at(1))
  assert.deepEqual(calls.notice, [])
  advance(10000)
  assert.equal(calls.retry.length, 1)
})

test('the notice clears when a probe retry succeeds without a zoom', () => {
  const { recovery, calls, advance } = setup()
  for (const delay of TILE_RETRY_DELAYS_MS) {
    recovery.fail('openmaptiles', at(1), ajax(503))
    advance(delay)
  }
  recovery.fail('openmaptiles', at(1), ajax(503))
  assert.deepEqual(calls.notice, [true])
  const retriesAfterGiveUp = calls.retry.length
  advance(TILE_RECOVERY_PROBE_MS)
  assert.equal(calls.retry.length, retriesAfterGiveUp + 1)
  recovery.succeed('openmaptiles', at(1))
  assert.deepEqual(calls.notice, [true, false])
})

test('a failed style keeps probing until the style document loads', () => {
  const styleUrl = 'https://tiles.openfreemap.org/styles/liberty'
  const { recovery, calls, advance } = setup()
  for (const delay of TILE_RETRY_DELAYS_MS) {
    recovery.failStyle(ajax(503, styleUrl))
    advance(delay)
  }
  recovery.failStyle(ajax(503, styleUrl))
  assert.deepEqual(calls.notice, [true])
  const styleRetries = calls.style
  advance(TILE_RECOVERY_PROBE_MS)
  assert.equal(calls.style, styleRetries + 1)
  recovery.succeedStyle()
  assert.deepEqual(calls.notice, [true, false])
})
