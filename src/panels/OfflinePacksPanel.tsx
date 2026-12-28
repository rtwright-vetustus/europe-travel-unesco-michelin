import { Icon } from '../Icon'
import type { Area } from '../data/area'
import type { SessionState } from '../data/auth'
import type { PublicRegionPack, StorageQuotaInfo, UserRegionSnapshot } from '../offline/packStore'
import {
  formatBytes,
  ONLINE_ONLY_NOTICES,
  type DownloadProgress,
  type PackUpdateCheck,
  type RemotePackCatalog,
} from '../offline/regionPacks'
import type { PwaInstallSnapshot } from '../offline/swRegister'
import './offline.css'

type Props = {
  online: boolean
  session: SessionState
  pwa: PwaInstallSnapshot
  packs: PublicRegionPack[]
  userSnapshots: Record<string, UserRegionSnapshot>
  catalog: RemotePackCatalog | null
  quota: StorageQuotaInfo
  totalStoredBytes: number
  downloadingAreaName: string | null
  progress: DownloadProgress | null
  error: string
  statusMessage: string
  updates: Record<string, PackUpdateCheck>
  onDownloadArea: (area: Area) => Promise<unknown>
  onCancelDownload: () => void
  onRemovePack: (packId: string) => Promise<void>
  onCheckUpdates: () => Promise<unknown>
  onFocusPack: (pack: PublicRegionPack) => void
  onOpenAreaPicker: () => void
  onPromptInstall: () => Promise<unknown>
  onApplySwUpdate: () => boolean
  onClose: () => void
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return iso.slice(0, 10)
  }
}

export function OfflinePacksPanel({
  online,
  session,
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
  onDownloadArea,
  onCancelDownload,
  onRemovePack,
  onCheckUpdates,
  onFocusPack,
  onOpenAreaPicker,
  onPromptInstall,
  onApplySwUpdate,
  onClose,
}: Props) {
  const quotaRatio =
    quota.supported && quota.quotaBytes > 0
      ? Math.min(100, Math.round((quota.usageBytes / quota.quotaBytes) * 100))
      : 0

  return (
    <div className="offline-panel">
      <div className="planner-head">
        <Icon name={online ? 'download' : 'offline'} />
        <strong>Offline regions</strong>
        <button type="button" onClick={onOpenAreaPicker}>
          <Icon name="area" size={16} /> Pick area
        </button>
        <button type="button" aria-label="Close offline regions" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>

      <div className="planner-body">
        <div className={`offline-status-card ${online ? '' : 'is-offline'}`} role="status">
          <div className="offline-status-top">
            <span className={`status-pill ${online ? 'online' : 'offline'}`}>
              <Icon name={online ? 'check' : 'offline'} size={14} />
              {online ? 'Online' : 'Offline mode'}
            </span>
            <span className="meta">
              {pwa.swStatus === 'ready' || pwa.swStatus === 'update-available'
                ? 'App shell cached for cold-start offline boot'
                : pwa.swStatus === 'registering'
                  ? 'Caching app shell…'
                  : 'Installable web app'}
            </span>
          </div>

          <div className="offline-pack-actions">
            {pwa.canPromptInstall && !pwa.installed && (
              <button
                type="button"
                className="primary"
                onClick={() => void onPromptInstall()}
              >
                <Icon name="install" size={16} /> Install app
              </button>
            )}
            {pwa.installed && (
              <span className="meta">Installed as standalone app.</span>
            )}
            {pwa.updateReady && (
              <button
                type="button"
                onClick={() => {
                  if (onApplySwUpdate()) window.location.reload()
                }}
              >
                <Icon name="sync" size={15} /> Reload for app update
              </button>
            )}
            {packs.length > 0 && (
              <button type="button" onClick={() => void onCheckUpdates()}>
                <Icon name="sync" size={15} /> Check pack updates
              </button>
            )}
          </div>
          {!pwa.installed && !pwa.canPromptInstall && (
            <p className="meta">
              On iPhone or Safari, use Share → Add to Home Screen to launch Wright Travel Guide offline in standalone mode.
            </p>
          )}
        </div>

        <div className="offline-quota-card">
          <div className="offline-download-head">
            <strong>Device offline storage</strong>
            <span>
              {formatBytes(totalStoredBytes)} across {packs.length}{' '}
              {packs.length === 1 ? 'region' : 'regions'}
            </span>
          </div>
          {quota.supported && quota.quotaBytes > 0 ? (
            <>
              <div
                className="offline-progress-bar"
                role="progressbar"
                aria-label="Browser storage usage"
                aria-valuenow={quotaRatio}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="offline-progress-fill" style={{ width: `${quotaRatio}%` }} />
              </div>
              <span className="meta">
                {formatBytes(quota.availableBytes)} free of {formatBytes(quota.quotaBytes)} browser quota.
              </span>
            </>
          ) : (
            <span className="meta">Storage quota estimates are managed automatically by your browser.</span>
          )}
        </div>

        {progress && downloadingAreaName && (
          <div className="offline-download-box" role="status" aria-live="polite">
            <div className="offline-download-head">
              <strong>Downloading: {downloadingAreaName}</strong>
              <span>{progress.percent}%</span>
            </div>
            <div
              className="offline-progress-bar"
              role="progressbar"
              aria-label={`Downloading ${downloadingAreaName}`}
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="offline-progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <div className="offline-progress-row">
              <span>{progress.message}</span>
              <button type="button" onClick={onCancelDownload}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="personal-alert error" role="alert">
            {error}
          </div>
        )}
        {statusMessage && !error && (
          <div className="personal-alert info" role="status">
            {statusMessage}
          </div>
        )}

        <div className="offline-policy-card">
          <strong>What works offline vs online-only</strong>
          <ul className="offline-policy-list">
            <li>
              <strong>Available offline:</strong> App shell, fonts, downloaded region maps, UNESCO sites &amp; components, verified boundaries, local entrances, open OSM national parks, and your previously saved stops, visited dates, and saved routes.
            </li>
            <li>
              <strong>Online-only:</strong> {ONLINE_ONLY_NOTICES.newRouting}
            </li>
            <li>
              <strong>Online-only:</strong> {ONLINE_ONLY_NOTICES.liveListings} {ONLINE_ONLY_NOTICES.privateMichelin}
            </li>
          </ul>
          <p className="meta">
            {session.authenticated
              ? `Private trip & route snapshots are isolated to ${session.user?.displayName} and automatically cleared on sign-out.`
              : 'Sign in to attach private synced trips and saved routes to your downloaded regions (cleared automatically on sign-out).'}
          </p>
        </div>

        <h3>Downloaded regions ({packs.length})</h3>
        {packs.length === 0 ? (
          <div className="offline-pack-card">
            <p className="meta">
              No offline regions downloaded yet. Open Explore area, choose a centre and radius, and select{' '}
              <strong>Download this area</strong>.
            </p>
            <button type="button" className="primary" onClick={onOpenAreaPicker}>
              <Icon name="area" size={16} /> Choose a region to download
            </button>
          </div>
        ) : (
          packs.map((pack) => {
            const snap = session.authenticated ? userSnapshots[pack.id] : null
            const updateCheck = updates[pack.id]
            return (
              <article className="offline-pack-card" key={pack.id}>
                <div className="offline-pack-head">
                  <div>
                    <h3>{pack.name}</h3>
                    <small>
                      {pack.area.km} km radius · {pack.area.lat.toFixed(3)}°, {pack.area.lon.toFixed(3)}° ·{' '}
                      {formatBytes(pack.storedBytes)} · Updated {formatDate(pack.updatedAt)}
                    </small>
                  </div>
                  <span
                    className={`status-pill ${
                      pack.archiveMode === 'protomaps-pmtiles' ? 'pmtiles' : 'fallback'
                    }`}
                  >
                    {pack.archiveMode === 'protomaps-pmtiles'
                      ? 'Protomaps v4 PMTiles'
                      : 'Heritage & vector pack'}
                  </span>
                </div>

                <div className="offline-pack-stats">
                  <span className="offline-stat-chip">
                    {pack.counts.sites} {pack.counts.sites === 1 ? 'site' : 'sites'} ({pack.counts.locations} locations)
                  </span>
                  <span className="offline-stat-chip">
                    {pack.counts.boundaries} {pack.counts.boundaries === 1 ? 'boundary' : 'boundaries'}
                  </span>
                  <span className="offline-stat-chip">
                    {pack.counts.entrances} {pack.counts.entrances === 1 ? 'entrance' : 'entrances'}
                  </span>
                  <span className="offline-stat-chip">
                    {pack.counts.parks} open {pack.counts.parks === 1 ? 'park' : 'parks'}
                  </span>
                  {snap && (
                    <span className="offline-stat-chip">
                      Personal: {snap.savedStopsCount} stops · {snap.savedRoutesCount} saved routes
                    </span>
                  )}
                </div>

                {updateCheck?.hasUpdate && (
                  <div className="personal-alert warning" role="status">
                    <strong>Update available:</strong> {updateCheck.reasons.join(' ')}
                  </div>
                )}

                <details className="offline-attributions">
                  <summary>
                    Licences &amp; attribution ({pack.attributions.required.length} sources
                    {pack.attributions.wikimediaImages.length
                      ? `, ${pack.attributions.wikimediaImages.length} Commons photos`
                      : ''}
                    )
                  </summary>
                  <ul>
                    {pack.attributions.required.map((item) => (
                      <li key={item.id}>
                        <strong>{item.source}</strong> ({item.license}): {item.attribution}
                      </li>
                    ))}
                    {snap && snap.savedRoutes.length > 0 && (
                      <li>
                        <strong>Saved routes:</strong>{' '}
                        {snap.savedRoutes[0].attribution.text} ({snap.savedRoutes[0].attribution.license})
                      </li>
                    )}
                  </ul>
                </details>

                <div className="offline-pack-actions">
                  <button type="button" onClick={() => onFocusPack(pack)}>
                    <Icon name="pin" size={15} /> View area
                  </button>
                  <button
                    type="button"
                    className={updateCheck?.hasUpdate ? 'primary' : ''}
                    disabled={Boolean(downloadingAreaName) || !online}
                    onClick={() => void onDownloadArea(pack.area)}
                  >
                    <Icon name="sync" size={15} /> {updateCheck?.hasUpdate ? 'Update' : 'Refresh'}
                  </button>
                  <button
                    type="button"
                    className="danger-btn"
                    disabled={Boolean(downloadingAreaName)}
                    onClick={() => void onRemovePack(pack.id)}
                  >
                    <Icon name="trash" size={15} /> Remove
                  </button>
                </div>
              </article>
            )
          })
        )}

        {catalog && catalog.packs.length > 0 && (
          <>
            <h3>Available Protomaps regional extracts</h3>
            {catalog.packs.map((entry) => {
              const centerLat = (entry.bounds[1] + entry.bounds[3]) / 2
              const centerLon = (entry.bounds[0] + entry.bounds[2]) / 2
              return (
                <div className="offline-pack-card" key={entry.id}>
                  <div className="offline-pack-head">
                    <div>
                      <strong>{entry.name}</strong>
                      <small>
                        Protomaps v{entry.protomapsSchemaVersion} · up to z{entry.maxZoom} ·{' '}
                        {formatBytes(entry.sizeBytes)} · {entry.license}
                      </small>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={Boolean(downloadingAreaName) || !online}
                    onClick={() =>
                      void onDownloadArea({
                        name: entry.name,
                        lat: centerLat,
                        lon: centerLon,
                        km: 50,
                      })
                    }
                  >
                    <Icon name="download" size={16} /> Download extract
                  </button>
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
