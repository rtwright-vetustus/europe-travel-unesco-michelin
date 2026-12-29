import { registerUserSignOutCleanup } from '../data/auth.ts'
import type { Area } from '../data/area.ts'
import type { VerifiedBoundaryRecord } from '../data/boundaries.ts'
import type { FeatureCollection, Park } from '../data/loadParks.ts'
import type { LocalFeature } from '../data/localFeatures.ts'
import type { SavedRoute } from '../data/routing.ts'
import type { PersonalTravelState } from '../data/trips.ts'
import type { Site } from '../data/types.ts'
import type { PackAttributions } from './rightsFilter.ts'

export type PackCoverageCounts = {
  sites: number
  locations: number
  boundaries: number
  localFeatures: number
  entrances: number
  parks: number
  wikimediaImages: number
}

export type PublicRegionPackData = {
  sites: Site[]
  boundaries: VerifiedBoundaryRecord[]
  localFeatures: LocalFeature[]
  parks: Park[]
  parkPolygons: FeatureCollection
  regionPolygon: FeatureCollection
}

export type PublicRegionPack = {
  id: string
  name: string
  area: Area
  bounds: [number, number, number, number]
  schemaVersion: 1
  protomapsSchemaVersion: '4'
  dataVersion: string
  archiveVersion: string | null
  catalogId: string | null
  archiveMode: 'protomaps-pmtiles' | 'local-data-fallback'
  archiveBytes: number
  storedBytes: number
  downloadedAt: string
  updatedAt: string
  counts: PackCoverageCounts
  attributions: PackAttributions
  data: PublicRegionPackData
}

export type UserRegionSnapshot = {
  key: string
  userId: string
  packId: string
  exportedAt: string
  storedBytes: number
  state: PersonalTravelState
  savedRoutes: SavedRoute[]
  savedStopsCount: number
  savedRoutesCount: number
}

export type StagedPackRecord = {
  stageId: string
  pack: PublicRegionPack
  archiveBytes: Uint8Array | null
  userSnapshot: UserRegionSnapshot | null
  createdAt: string
}

export type StorageQuotaInfo = {
  supported: boolean
  usageBytes: number
  quotaBytes: number
  availableBytes: number
}

export interface OfflinePackStorageAdapter {
  readonly kind: 'indexeddb' | 'memory'
  listPublicPacks(): Promise<PublicRegionPack[]>
  getPublicPack(packId: string): Promise<PublicRegionPack | null>
  getArchiveBytes(packId: string): Promise<Uint8Array | null>
  deletePublicPack(packId: string): Promise<void>
  putStagedPack(staged: StagedPackRecord): Promise<void>
  commitStagedPack(stageId: string): Promise<PublicRegionPack>
  rollbackStagedPack(stageId: string): Promise<void>
  listStagedIds(): Promise<string[]>
  getUserSnapshot(userId: string, packId: string): Promise<UserRegionSnapshot | null>
  listUserSnapshots(userId: string): Promise<UserRegionSnapshot[]>
  putUserSnapshot(snapshot: UserRegionSnapshot): Promise<void>
  purgeUserSnapshots(userId: string): Promise<number>
  getQuotaInfo(): Promise<StorageQuotaInfo>
}

export class QuotaExceededStorageError extends Error {
  readonly code = 'QUOTA_EXCEEDED'
  constructor(message = 'Not enough device storage space to save this offline region pack.') {
    super(message)
    this.name = 'QuotaExceededError'
  }
}

export function userSnapshotKey(userId: string, packId: string): string {
  return `user:${userId}:pack:${packId}`
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { name?: string; code?: number | string; message?: string }
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014 ||
    err.code === 'QUOTA_EXCEEDED' ||
    /quota/i.test(err.message || '')
  )
}

function estimateJsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

/**
 * Deterministic in-memory storage adapter with optional quota limits for unit tests
 * and environments without IndexedDB.
 */
export function createMemoryPackStorage(options: {
  quotaBytes?: number
  initialUsageBytes?: number
} = {}): OfflinePackStorageAdapter {
  const quotaBytes = options.quotaBytes ?? 500 * 1024 * 1024
  const initialUsage = options.initialUsageBytes ?? 0

  const publicPacks = new Map<string, PublicRegionPack>()
  const archives = new Map<string, Uint8Array>()
  const userSnapshots = new Map<string, UserRegionSnapshot>()
  const staging = new Map<string, StagedPackRecord>()

  function currentUsageBytes(): number {
    let total = initialUsage
    for (const pack of publicPacks.values()) {
      total += pack.storedBytes
    }
    for (const snap of userSnapshots.values()) {
      total += snap.storedBytes
    }
    for (const st of staging.values()) {
      total += st.pack.storedBytes + (st.userSnapshot?.storedBytes ?? 0)
    }
    return total
  }

  function assertFits(additionalBytes: number) {
    if (currentUsageBytes() + additionalBytes > quotaBytes) {
      throw new QuotaExceededStorageError(
        `Storage quota exceeded: cannot write ${additionalBytes.toLocaleString()} bytes within ${quotaBytes.toLocaleString()} byte quota.`,
      )
    }
  }

  return {
    kind: 'memory',

    async listPublicPacks() {
      return [...publicPacks.values()]
        .map((pack) => structuredClone(pack))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },

    async getPublicPack(packId) {
      const pack = publicPacks.get(packId)
      return pack ? structuredClone(pack) : null
    },

    async getArchiveBytes(packId) {
      const bytes = archives.get(packId)
      return bytes ? new Uint8Array(bytes) : null
    },

    async deletePublicPack(packId) {
      publicPacks.delete(packId)
      archives.delete(packId)
      for (const [key, snap] of userSnapshots.entries()) {
        if (snap.packId === packId) {
          userSnapshots.delete(key)
        }
      }
    },

    async putStagedPack(staged) {
      const bytes =
        staged.pack.storedBytes +
        (staged.userSnapshot?.storedBytes ?? 0)
      assertFits(bytes)
      staging.set(staged.stageId, {
        stageId: staged.stageId,
        pack: structuredClone(staged.pack),
        archiveBytes: staged.archiveBytes ? new Uint8Array(staged.archiveBytes) : null,
        userSnapshot: staged.userSnapshot ? structuredClone(staged.userSnapshot) : null,
        createdAt: staged.createdAt,
      })
    },

    async commitStagedPack(stageId) {
      const staged = staging.get(stageId)
      if (!staged) {
        throw new Error(`Cannot commit missing staged pack: ${stageId}`)
      }
      publicPacks.set(staged.pack.id, structuredClone(staged.pack))
      if (staged.archiveBytes) {
        archives.set(staged.pack.id, new Uint8Array(staged.archiveBytes))
      } else {
        archives.delete(staged.pack.id)
      }
      if (staged.userSnapshot) {
        userSnapshots.set(staged.userSnapshot.key, structuredClone(staged.userSnapshot))
      }
      staging.delete(stageId)
      return structuredClone(staged.pack)
    },

    async rollbackStagedPack(stageId) {
      staging.delete(stageId)
    },

    async listStagedIds() {
      return [...staging.keys()]
    },

    async getUserSnapshot(userId, packId) {
      const snap = userSnapshots.get(userSnapshotKey(userId, packId))
      return snap ? structuredClone(snap) : null
    },

    async listUserSnapshots(userId) {
      const result: UserRegionSnapshot[] = []
      for (const snap of userSnapshots.values()) {
        if (snap.userId === userId) {
          result.push(structuredClone(snap))
        }
      }
      return result
    },

    async putUserSnapshot(snapshot) {
      const existing = userSnapshots.get(snapshot.key)
      const delta = Math.max(0, snapshot.storedBytes - (existing?.storedBytes ?? 0))
      assertFits(delta)
      userSnapshots.set(snapshot.key, structuredClone(snapshot))
    },

    async purgeUserSnapshots(userId) {
      let removed = 0
      for (const [key, snap] of userSnapshots.entries()) {
        if (snap.userId === userId) {
          userSnapshots.delete(key)
          removed += 1
        }
      }
      // Also clear any staged snapshot belonging to the signed-out user
      for (const [stageId, staged] of staging.entries()) {
        if (staged.userSnapshot?.userId === userId) {
          staging.set(stageId, { ...staged, userSnapshot: null })
        }
      }
      return removed
    },

    async getQuotaInfo() {
      const usageBytes = currentUsageBytes()
      return {
        supported: true,
        usageBytes,
        quotaBytes,
        availableBytes: Math.max(0, quotaBytes - usageBytes),
      }
    },
  }
}

const IDB_NAME = 'wright-travel-guide-offline-v1'
const IDB_VERSION = 1
const STORE_PUBLIC_PACKS = 'publicPacks'
const STORE_ARCHIVES = 'archives'
const STORE_USER_SNAPSHOTS = 'userSnapshots'
const STORE_STAGING = 'staging'

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_PUBLIC_PACKS)) {
        db.createObjectStore(STORE_PUBLIC_PACKS, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_ARCHIVES)) {
        db.createObjectStore(STORE_ARCHIVES, { keyPath: 'packId' })
      }
      if (!db.objectStoreNames.contains(STORE_USER_SNAPSHOTS)) {
        const store = db.createObjectStore(STORE_USER_SNAPSHOTS, { keyPath: 'key' })
        store.createIndex('byUserId', 'userId', { unique: false })
        store.createIndex('byPackId', 'packId', { unique: false })
      }
      if (!db.objectStoreNames.contains(STORE_STAGING)) {
        db.createObjectStore(STORE_STAGING, { keyPath: 'stageId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open offline IndexedDB.'))
  })
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB operation failed.'))
  })
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'))
  })
}

/**
 * Browser IndexedDB pack storage with separate object stores for shared rights-cleared
 * `publicPacks`/`archives` vs strictly user-scoped `userSnapshots`, plus atomic staging.
 */
export function createIndexedDbPackStorage(): OfflinePackStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null
  const getDb = () => {
    if (!dbPromise) dbPromise = openOfflineDb()
    return dbPromise
  }

  return {
    kind: 'indexeddb',

    async listPublicPacks() {
      const db = await getDb()
      const tx = db.transaction(STORE_PUBLIC_PACKS, 'readonly')
      const all = await idbReq<PublicRegionPack[]>(tx.objectStore(STORE_PUBLIC_PACKS).getAll())
      return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },

    async getPublicPack(packId) {
      const db = await getDb()
      const tx = db.transaction(STORE_PUBLIC_PACKS, 'readonly')
      const item = await idbReq<PublicRegionPack | undefined>(
        tx.objectStore(STORE_PUBLIC_PACKS).get(packId),
      )
      return item ?? null
    },

    async getArchiveBytes(packId) {
      const db = await getDb()
      const tx = db.transaction(STORE_ARCHIVES, 'readonly')
      const row = await idbReq<{ packId: string; bytes: ArrayBuffer | Uint8Array } | undefined>(
        tx.objectStore(STORE_ARCHIVES).get(packId),
      )
      if (!row?.bytes) return null
      return row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes)
    },

    async deletePublicPack(packId) {
      const db = await getDb()
      const tx = db.transaction(
        [STORE_PUBLIC_PACKS, STORE_ARCHIVES, STORE_USER_SNAPSHOTS],
        'readwrite',
      )
      tx.objectStore(STORE_PUBLIC_PACKS).delete(packId)
      tx.objectStore(STORE_ARCHIVES).delete(packId)
      const userStore = tx.objectStore(STORE_USER_SNAPSHOTS)
      const index = userStore.index('byPackId')
      const keys = await idbReq<IDBValidKey[]>(index.getAllKeys(packId))
      for (const key of keys) {
        userStore.delete(key)
      }
      await idbTxDone(tx)
    },

    async putStagedPack(staged) {
      const db = await getDb()
      const tx = db.transaction(STORE_STAGING, 'readwrite')
      tx.objectStore(STORE_STAGING).put(staged)
      await idbTxDone(tx)
    },

    async commitStagedPack(stageId) {
      const db = await getDb()
      const tx = db.transaction(
        [STORE_STAGING, STORE_PUBLIC_PACKS, STORE_ARCHIVES, STORE_USER_SNAPSHOTS],
        'readwrite',
      )
      const stagingStore = tx.objectStore(STORE_STAGING)
      const staged = await idbReq<StagedPackRecord | undefined>(stagingStore.get(stageId))
      if (!staged) {
        tx.abort()
        throw new Error(`Cannot commit missing staged pack: ${stageId}`)
      }
      tx.objectStore(STORE_PUBLIC_PACKS).put(staged.pack)
      if (staged.archiveBytes) {
        tx.objectStore(STORE_ARCHIVES).put({
          packId: staged.pack.id,
          bytes: staged.archiveBytes,
        })
      } else {
        tx.objectStore(STORE_ARCHIVES).delete(staged.pack.id)
      }
      if (staged.userSnapshot) {
        tx.objectStore(STORE_USER_SNAPSHOTS).put(staged.userSnapshot)
      }
      stagingStore.delete(stageId)
      await idbTxDone(tx)
      return staged.pack
    },

    async rollbackStagedPack(stageId) {
      const db = await getDb()
      const tx = db.transaction(STORE_STAGING, 'readwrite')
      tx.objectStore(STORE_STAGING).delete(stageId)
      await idbTxDone(tx)
    },

    async listStagedIds() {
      const db = await getDb()
      const tx = db.transaction(STORE_STAGING, 'readonly')
      const keys = await idbReq<IDBValidKey[]>(tx.objectStore(STORE_STAGING).getAllKeys())
      return keys.map(String)
    },

    async getUserSnapshot(userId, packId) {
      const db = await getDb()
      const tx = db.transaction(STORE_USER_SNAPSHOTS, 'readonly')
      const snap = await idbReq<UserRegionSnapshot | undefined>(
        tx.objectStore(STORE_USER_SNAPSHOTS).get(userSnapshotKey(userId, packId)),
      )
      return snap ?? null
    },

    async listUserSnapshots(userId) {
      const db = await getDb()
      const tx = db.transaction(STORE_USER_SNAPSHOTS, 'readonly')
      const index = tx.objectStore(STORE_USER_SNAPSHOTS).index('byUserId')
      return idbReq<UserRegionSnapshot[]>(index.getAll(userId))
    },

    async putUserSnapshot(snapshot) {
      const db = await getDb()
      const tx = db.transaction(STORE_USER_SNAPSHOTS, 'readwrite')
      tx.objectStore(STORE_USER_SNAPSHOTS).put(snapshot)
      await idbTxDone(tx)
    },

    async purgeUserSnapshots(userId) {
      const db = await getDb()
      const tx = db.transaction([STORE_USER_SNAPSHOTS, STORE_STAGING], 'readwrite')
      const store = tx.objectStore(STORE_USER_SNAPSHOTS)
      const index = store.index('byUserId')
      const keys = await idbReq<IDBValidKey[]>(index.getAllKeys(userId))
      for (const key of keys) {
        store.delete(key)
      }
      await idbTxDone(tx)
      return keys.length
    },

    async getQuotaInfo() {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        try {
          const est = await navigator.storage.estimate()
          const quotaBytes = Number(est.quota ?? 0)
          const usageBytes = Number(est.usage ?? 0)
          if (quotaBytes > 0) {
            return {
              supported: true,
              usageBytes,
              quotaBytes,
              availableBytes: Math.max(0, quotaBytes - usageBytes),
            }
          }
        } catch {
          // Fall through to unsupported estimate
        }
      }
      const packs = await this.listPublicPacks()
      const usageBytes = packs.reduce((sum, p) => sum + p.storedBytes, 0)
      return {
        supported: false,
        usageBytes,
        quotaBytes: 0,
        availableBytes: Number.MAX_SAFE_INTEGER,
      }
    },
  }
}

let defaultStorage: OfflinePackStorageAdapter | null = null
let signOutHookRegistered = false

export function getDefaultOfflinePackStorage(): OfflinePackStorageAdapter {
  if (!defaultStorage) {
    defaultStorage =
      typeof indexedDB !== 'undefined'
        ? createIndexedDbPackStorage()
        : createMemoryPackStorage()
  }
  if (!signOutHookRegistered) {
    signOutHookRegistered = true
    registerUserSignOutCleanup(async (userId: string) => {
      if (defaultStorage) {
        await defaultStorage.purgeUserSnapshots(userId)
      }
    })
  }
  return defaultStorage
}

/**
 * Registers a specific pack storage instance with Stage 3A's sign-out / account-switch
 * cleanup hook (returns the unsubscribe function; useful for deterministic tests).
 */
export function bindPackStorageSignOutCleanup(storage: OfflinePackStorageAdapter): () => void {
  return registerUserSignOutCleanup(async (userId: string) => {
    await storage.purgeUserSnapshots(userId)
  })
}

export function measureSnapshotBytes(snapshot: Omit<UserRegionSnapshot, 'storedBytes'>): number {
  return estimateJsonBytes(snapshot)
}
