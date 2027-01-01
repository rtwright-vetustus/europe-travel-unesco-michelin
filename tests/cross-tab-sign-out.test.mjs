import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACTIVE_USER_STORAGE_KEY,
  AUTH_BROADCAST_CHANNEL,
  AUTH_BROADCAST_STORAGE_KEY,
  broadcastSignOut,
  signOut,
  subscribeAuthBroadcast,
  userStorageKey,
} from '../src/data/auth.ts'

function createMemoryBrowserStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    get length() {
      return map.size
    },
    key(index) {
      return [...map.keys()][index] ?? null
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
  }
}

test('sign-out broadcasts to other listeners and clears the signed-in cache', async () => {
  const storage = createMemoryBrowserStorage()
  const userId = 'u_tabsignout'
  storage.setItem(ACTIVE_USER_STORAGE_KEY, userId)
  storage.setItem(userStorageKey(userId, 'profile'), JSON.stringify({ id: userId, email: 'tabs@example.com' }))
  storage.setItem(userStorageKey(userId, 'trips'), JSON.stringify({ trips: [{ id: 't1' }] }))

  const received = []
  const unsubscribe = subscribeAuthBroadcast((event) => {
    received.push(event)
  })

  const peer = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(AUTH_BROADCAST_CHANNEL)
  const peerMessages = []
  peer?.addEventListener('message', (message) => {
    peerMessages.push(message.data)
  })

  try {
    const removed = await signOut({
      userId,
      storage,
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    })

    assert.ok(removed.includes(userStorageKey(userId, 'trips')))
    assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), null)
    assert.equal(storage.getItem(userStorageKey(userId, 'profile')), null)
    assert.equal(storage.getItem(AUTH_BROADCAST_STORAGE_KEY), null)

    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(peerMessages.length, 1)
    assert.deepEqual(peerMessages[0], { type: 'sign-out', userId })
    // The sending process also keeps a subscriber for other tabs; BroadcastChannel
    // does not deliver a message back to the channel that posted it.
    assert.equal(received.length, 0)
  } finally {
    unsubscribe()
    peer?.close()
  }
})

test('a second subscriber receives a later sign-out broadcast', async () => {
  const received = []
  const unsubscribe = subscribeAuthBroadcast((event) => {
    received.push(event)
  })
  try {
    broadcastSignOut('u_secondtab')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(received.length, 0)

    const peer = new BroadcastChannel(AUTH_BROADCAST_CHANNEL)
    peer.postMessage({ type: 'sign-out', userId: 'u_secondtab' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    peer.close()

    assert.deepEqual(received, [{ type: 'sign-out', userId: 'u_secondtab' }])
  } finally {
    unsubscribe()
  }
})
