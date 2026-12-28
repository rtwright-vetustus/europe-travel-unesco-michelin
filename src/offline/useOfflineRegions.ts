import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Area } from '../data/area'
import type { SavedRoute } from '../data/routing'
import type { PersonalTravelState } from '../data/trips'
import {
  getDefaultOfflinePackStorage,
  type PublicRegionPack,
  type StorageQuotaInfo,
  type UserRegionSnapshot,
} from './packStore'
import { setLocalPmtilesArchiveResolver } from './pmtilesProtocol'
import {
  checkRegionPackUpdate,
  downloadRegionPack,
  estimateRegionPackSize,
  fetchRemotePackCatalog,
  refreshUserSnapshotsForPacks,
  removeRegionPack,
  type DownloadProgress,
  type PackSizeEstimate,
  type PackUpdateCheck,
  type RegionalSourceDatasets,
  type RemotePackCatalog,
} from './regionPacks'
import {
  applyServiceWorkerUpdate,
  getPwaSnapshot,
  promptPwaInstall,
  registerOfflineServiceWorker,
  subscribePwaSnapshot,
  type PwaInstallSnapshot,
} from './swRegister'

export function useOfflineRegions(options: {
  online: boolean
  userId: string | null
  travelState: PersonalTravelState
  savedRoutes: SavedRoute[]
  datasets: RegionalSourceDatasets
}) {
  const { online, userId, travelState, savedRoutes, datasets } = options
  const storage = useMemo(() => getDefaultOfflinePackStorage(), [])

  const [pwa, setPwa] = useState<PwaInstallSnapshot>(getPwaSnapshot)
  const [packs, setPacks] = useState<PublicRegionPack[]>([])
  const [userSnapshots, setUserSnapshots] = useState<Record<string, UserRegionSnapshot>>({})
  const [catalog, setCatalog] = useState<RemotePackCatalog | null>(null)
  const [quota, setQuota] = useState<StorageQuotaInfo>({
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    availableBytes: Number.MAX_SAFE_INTEGER,
  })
  const [downloadingAreaName, setDownloadingAreaName] = useState<string | null>(null)
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [error, setError] = useState<string>('')
  const [statusMessage, setStatusMessage] = useState<string>('')
  const [updates, setUpdates] = useState<Record<string, PackUpdateCheck>>({})

  const abortRef = useRef<AbortController | null>(null)

  // Register Service Worker & wire PMTiles local archive resolver once
  useEffect(() => {
    setLocalPmtilesArchiveResolver((packId) => storage.getArchiveBytes(packId))
    const unsub = subscribePwaSnapshot(setPwa)
    void registerOfflineServiceWorker()
    return () => {
      unsub()
    }
  }, [storage])

  const reloadStoredPacks = useCallback(async () => {
    try {
      const [storedPacks, quotaInfo] = await Promise.all([
        storage.listPublicPacks(),
        storage.getQuotaInfo(),
      ])
      setPacks(storedPacks)
      setQuota(quotaInfo)
      if (userId) {
        const snaps = await storage.listUserSnapshots(userId)
        setUserSnapshots(Object.fromEntries(snaps.map((s) => [s.packId, s])))
      } else {
        setUserSnapshots({})
      }
    } catch {
      // IndexedDB unavailable in private browsing or restricted context
    }
  }, [storage, userId])

  useEffect(() => {
    let active = true
    Promise.all([storage.listPublicPacks(), storage.getQuotaInfo()])
      .then(async ([storedPacks, quotaInfo]) => {
        if (!active) return
        setPacks(storedPacks)
        setQuota(quotaInfo)
        if (userId) {
          const snaps = await storage.listUserSnapshots(userId)
          if (active) setUserSnapshots(Object.fromEntries(snaps.map((s) => [s.packId, s])))
        } else {
          setUserSnapshots({})
        }
      })
      .catch(() => {
        // IndexedDB unavailable in private browsing or restricted context
      })
    return () => {
      active = false
    }
  }, [storage, userId])

  // Load optional remote Protomaps regional extract catalog when online
  useEffect(() => {
    if (!online) return
    const controller = new AbortController()
    fetchRemotePackCatalog({ signal: controller.signal })
      .then((loaded) => {
        if (!controller.signal.aborted) setCatalog(loaded)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [online])

  // Keep signed-in user's private offline snapshots synchronized with trips & saved routes
  useEffect(() => {
    if (!userId || packs.length === 0) return
    refreshUserSnapshotsForPacks({
      userId,
      storage,
      stateOverride: travelState,
      routesOverride: savedRoutes,
    })
      .then((snaps) => {
        setUserSnapshots(Object.fromEntries(snaps.map((s) => [s.packId, s])))
      })
      .catch(() => {})
  }, [userId, travelState, savedRoutes, packs.length, storage])

  const estimateArea = useCallback(
    (area: Area): PackSizeEstimate => estimateRegionPackSize(area, datasets, catalog),
    [datasets, catalog],
  )

  const startDownload = useCallback(
    async (area: Area) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setError('')
      setStatusMessage('')
      setDownloadingAreaName(area.name)
      setProgress({
        phase: 'quota-check',
        percent: 5,
        loadedBytes: 0,
        totalBytes: 1,
        message: 'Preparing offline region download…',
      })

      try {
        const result = await downloadRegionPack({
          area,
          datasets,
          storage,
          userId,
          userStateOverride: userId ? travelState : null,
          userRoutesOverride: userId ? savedRoutes : null,
          catalog,
          signal: controller.signal,
          onProgress: setProgress,
        })
        await reloadStoredPacks()
        setUpdates((prev) => {
          const next = { ...prev }
          delete next[result.pack.id]
          return next
        })
        setStatusMessage(`Downloaded "${result.pack.name}" for offline use.`)
        return result.pack
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setStatusMessage('Download cancelled. Temporary files were cleaned up.')
        } else {
          setError(err instanceof Error ? err.message : 'Offline region download failed.')
        }
        return null
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
        }
        setDownloadingAreaName(null)
        setProgress(null)
      }
    },
    [datasets, storage, userId, travelState, savedRoutes, catalog, reloadStoredPacks],
  )

  const cancelDownload = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const removePack = useCallback(
    async (packId: string) => {
      setError('')
      await removeRegionPack(packId, storage)
      await reloadStoredPacks()
      setUpdates((prev) => {
        const next = { ...prev }
        delete next[packId]
        return next
      })
      setStatusMessage('Offline region removed from this device.')
    },
    [storage, reloadStoredPacks],
  )

  const checkUpdates = useCallback(async () => {
    setError('')
    let latestCatalog = catalog
    if (online) {
      latestCatalog = await fetchRemotePackCatalog().catch(() => catalog)
      if (latestCatalog) setCatalog(latestCatalog)
    }
    const nextUpdates: Record<string, PackUpdateCheck> = {}
    let availableCount = 0
    for (const pack of packs) {
      const check = checkRegionPackUpdate(pack, datasets, latestCatalog)
      nextUpdates[pack.id] = check
      if (check.hasUpdate) availableCount += 1
    }
    setUpdates(nextUpdates)
    setStatusMessage(
      availableCount > 0
        ? `${availableCount} offline region ${availableCount === 1 ? 'pack has' : 'packs have'} an update available.`
        : 'All downloaded regions are up to date.',
    )
    return nextUpdates
  }, [catalog, online, packs, datasets])

  const totalStoredBytes = useMemo(
    () => packs.reduce((sum, pack) => sum + pack.storedBytes, 0),
    [packs],
  )

  return {
    pwa,
    packs,
    userSnapshots,
    catalog,
    quota,
    totalStoredBytes,
    downloadingAreaName,
    progress,
    error,
    statusMessage,
    updates,
    storage,
    estimateArea,
    startDownload,
    cancelDownload,
    removePack,
    checkUpdates,
    promptInstall: promptPwaInstall,
    applySwUpdate: applyServiceWorkerUpdate,
    reloadStoredPacks,
  }
}
