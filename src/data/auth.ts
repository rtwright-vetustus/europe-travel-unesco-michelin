export type AuthUser = {
  id: string
  email: string
  displayName: string
  createdAt: string
}

export type SessionState = {
  authenticated: boolean
  configured: boolean
  invitesConfigured: boolean
  user: AuthUser | null
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export const ACTIVE_USER_STORAGE_KEY = 'wright.travel.activeUser.v1'
export const USER_STORAGE_PREFIX = 'wright.travel.user.'

const signOutCleanupCallbacks = new Set<(userId: string) => void | Promise<void>>()

export function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    return null
  }
  return null
}

export function userStoragePrefix(userId: string): string {
  return `${USER_STORAGE_PREFIX}${userId}.`
}

export function userStorageKey(userId: string, namespace: string): string {
  return `${USER_STORAGE_PREFIX}${userId}.${namespace}.v1`
}

/**
 * Registers a cleanup callback invoked whenever a user signs out or switches accounts.
 * Used by Stage 3B offline packs (IndexedDB / Cache API) to purge user-scoped cached state.
 */
export function registerUserSignOutCleanup(
  callback: (userId: string) => void | Promise<void>,
): () => void {
  signOutCleanupCallbacks.add(callback)
  return () => {
    signOutCleanupCallbacks.delete(callback)
  }
}

export function listUserStorageKeys(userId: string, storage: StorageLike | null = getBrowserStorage()): string[] {
  if (!storage || !userId) return []
  const prefix = userStoragePrefix(userId)
  const keys: string[] = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key && key.startsWith(prefix)) {
      keys.push(key)
    }
  }
  return keys
}

export async function clearUserLocalData(
  userId: string,
  storage: StorageLike | null = getBrowserStorage(),
): Promise<string[]> {
  const removed: string[] = []
  if (storage && userId) {
    const keys = listUserStorageKeys(userId, storage)
    for (const key of keys) {
      storage.removeItem(key)
      removed.push(key)
    }
    if (storage.getItem(ACTIVE_USER_STORAGE_KEY) === userId) {
      storage.removeItem(ACTIVE_USER_STORAGE_KEY)
    }
  }

  for (const callback of signOutCleanupCallbacks) {
    try {
      await callback(userId)
    } catch {
      // Ignore individual cleanup failures so remaining hooks still execute.
    }
  }

  return removed
}

/**
 * Ensures two accounts signing in sequentially on the same device never share cached data.
 * If another user was previously active on this browser, their local cache is purged first.
 */
export async function ensureIsolatedUserStorage(
  nextUserId: string,
  storage: StorageLike | null = getBrowserStorage(),
): Promise<string[]> {
  if (!storage || !nextUserId) return []
  const previousUserId = storage.getItem(ACTIVE_USER_STORAGE_KEY)
  let cleared: string[] = []
  if (previousUserId && previousUserId !== nextUserId) {
    cleared = await clearUserLocalData(previousUserId, storage)
  }
  storage.setItem(ACTIVE_USER_STORAGE_KEY, nextUserId)
  return cleared
}

export function writeCachedUserProfile(
  user: AuthUser,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  if (!storage || !user?.id) return
  storage.setItem(userStorageKey(user.id, 'profile'), JSON.stringify(user))
}

export function readOfflineActiveUser(
  storage: StorageLike | null = getBrowserStorage(),
): AuthUser | null {
  if (!storage) return null
  const activeUserId = storage.getItem(ACTIVE_USER_STORAGE_KEY)
  if (!activeUserId) return null
  const raw = storage.getItem(userStorageKey(activeUserId, 'profile'))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<AuthUser>
    if (parsed && parsed.id === activeUserId && typeof parsed.email === 'string') {
      return {
        id: parsed.id,
        email: parsed.email,
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : parsed.email,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      }
    }
  } catch {
    // Ignore corrupt cached profile
  }
  return null
}

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    if (body?.error) return body.error
  } catch {
    // Ignore non-JSON error responses.
  }
  return fallback
}

export async function fetchSession(
  options: { fetchImpl?: typeof fetch; storage?: StorageLike | null } = {},
): Promise<SessionState> {
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const response = await fetchImpl('/api/auth/session', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    return {
      authenticated: false,
      configured: false,
      invitesConfigured: false,
      user: null,
    }
  }
  const data = (await response.json()) as SessionState
  if (data.authenticated && data.user) {
    await ensureIsolatedUserStorage(data.user.id, storage)
    writeCachedUserProfile(data.user, storage)
  }
  return data
}

export async function registerWithInvite(
  input: { email: string; password: string; displayName?: string; inviteCode: string },
  options: { fetchImpl?: typeof fetch; storage?: StorageLike | null } = {},
): Promise<AuthUser> {
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const response = await fetchImpl('/api/auth/register', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Could not create account.'))
  }
  const data = (await response.json()) as { user: AuthUser }
  await ensureIsolatedUserStorage(data.user.id, storage)
  writeCachedUserProfile(data.user, storage)
  return data.user
}

export async function signIn(
  input: { email: string; password: string },
  options: { fetchImpl?: typeof fetch; storage?: StorageLike | null } = {},
): Promise<AuthUser> {
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const response = await fetchImpl('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Could not sign in.'))
  }
  const data = (await response.json()) as { user: AuthUser }
  await ensureIsolatedUserStorage(data.user.id, storage)
  writeCachedUserProfile(data.user, storage)
  return data.user
}

export async function signOut(
  options: { userId?: string | null; fetchImpl?: typeof fetch; storage?: StorageLike | null } = {},
): Promise<string[]> {
  const fetchImpl = options.fetchImpl ?? fetch
  const storage = options.storage !== undefined ? options.storage : getBrowserStorage()
  const activeUserId = options.userId || storage?.getItem(ACTIVE_USER_STORAGE_KEY) || ''
  try {
    await fetchImpl('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
  } catch {
    // Always purge local user cache on sign-out even if network is offline.
  }
  if (activeUserId) {
    return clearUserLocalData(activeUserId, storage)
  }
  return []
}
