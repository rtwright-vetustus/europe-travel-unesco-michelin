import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampArchaeologyListScrollTop,
  computeArchaeologyListWindow,
  resolveArchaeologyListScrollTop,
} from '../src/panels/archaeologyListWindow.ts'
import { resolveExpandedArchaeologyHit } from '../src/map/archaeologyHit.ts'

test('list window uses a remounted viewport at offset 0 instead of a stale stored offset', () => {
  const staleStored = 2400
  const remountedLive = 0
  const viewportHeight = 640
  const totalCount = 80

  const staleWindow = computeArchaeologyListWindow({
    scrollTop: staleStored,
    viewportHeight,
    totalCount,
  })
  assert.ok(staleWindow.startIndex > 0)
  assert.ok(staleWindow.startIndex >= 19)

  const syncedScroll = resolveArchaeologyListScrollTop({
    storedScrollTop: staleStored,
    liveScrollTop: remountedLive,
    totalHeight: totalCount * 96,
    viewportHeight,
  })
  assert.equal(syncedScroll, 0)

  const syncedWindow = computeArchaeologyListWindow({
    scrollTop: syncedScroll,
    viewportHeight,
    totalCount,
  })
  assert.equal(syncedWindow.startIndex, 0)
  assert.ok(syncedWindow.endIndex > 0)
})

test('list scroll clamps when the result set shrinks', () => {
  const previousScroll = 4800
  const viewportHeight = 640
  const nextCount = 10
  const nextHeight = nextCount * 96
  const clamped = clampArchaeologyListScrollTop(previousScroll, nextHeight, viewportHeight)
  assert.equal(clamped, Math.max(0, nextHeight - viewportHeight))

  const window = computeArchaeologyListWindow({
    scrollTop: previousScroll,
    viewportHeight,
    totalCount: nextCount,
  })
  assert.ok(window.endIndex <= nextCount)
  assert.ok(window.startIndex < nextCount)
  assert.ok(window.endIndex > window.startIndex)
})

test('hidden list keeps stored scroll until a live viewport offset is available', () => {
  const stored = 960
  const hidden = resolveArchaeologyListScrollTop({
    storedScrollTop: stored,
    liveScrollTop: null,
    totalHeight: 80 * 96,
    viewportHeight: 640,
  })
  assert.equal(hidden, stored)

  const shownAgain = resolveArchaeologyListScrollTop({
    storedScrollTop: stored,
    liveScrollTop: 0,
    totalHeight: 80 * 96,
    viewportHeight: 640,
  })
  assert.equal(shownAgain, 0)
})

test('expanded archaeology clicks preview instead of selecting a hidden detail panel', () => {
  assert.equal(
    resolveExpandedArchaeologyHit({
      isExpanded: true,
      siteFound: true,
      hasPointGeometry: true,
    }),
    'preview',
  )
  assert.equal(
    resolveExpandedArchaeologyHit({
      isExpanded: false,
      siteFound: true,
      hasPointGeometry: true,
    }),
    'select',
  )
  assert.equal(
    resolveExpandedArchaeologyHit({
      isExpanded: true,
      siteFound: false,
      hasPointGeometry: true,
    }),
    'select',
  )
})
