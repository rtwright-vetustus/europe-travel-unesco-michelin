import { Icon } from '../Icon'
import { listBaseStyles, type BaseStyleId } from './styles'
import type { Capability3D, Effective3DState } from './terrain3d'

type Props = {
  baseStyle: BaseStyleId
  onBaseStyle: (style: BaseStyleId) => void
  whLayer: boolean
  onToggleWhLayer: () => void
  showParkToggle: boolean
  parkLayer: boolean
  onToggleParkLayer: () => void
  parksUnavailable: boolean
  parksSourceLabel?: string
  archLayer: boolean
  onToggleArchLayer: () => void
  archaeologyUnavailable: boolean
  showRoadToggle: boolean
  roadLayer: boolean
  onToggleRoadLayer: () => void
  roadsUnavailable: boolean
  garageLayer: boolean
  onToggleGarageLayer: () => void
  garagesUnavailable: boolean
  showGravelToggle: boolean
  gravelLayer: boolean
  onToggleGravelLayer: () => void
  gravelUnavailable: boolean
  trackLayer: boolean
  onToggleTrackLayer: () => void
  tracksUnavailable: boolean
  showLocalFeatures: boolean
  onToggleLocalFeatures: () => void
  terrain3d: boolean
  buildings3d: boolean
  onToggleTerrain3d: () => void
  onToggleBuildings3d: () => void
  capability3D: Capability3D
  effective3D: Effective3DState
}

export function MapStyleControls({
  baseStyle,
  onBaseStyle,
  whLayer,
  onToggleWhLayer,
  showParkToggle,
  parkLayer,
  onToggleParkLayer,
  parksUnavailable,
  parksSourceLabel,
  archLayer,
  onToggleArchLayer,
  archaeologyUnavailable,
  showRoadToggle,
  roadLayer,
  onToggleRoadLayer,
  roadsUnavailable,
  garageLayer,
  onToggleGarageLayer,
  garagesUnavailable,
  showGravelToggle,
  gravelLayer,
  onToggleGravelLayer,
  gravelUnavailable,
  trackLayer,
  onToggleTrackLayer,
  tracksUnavailable,
  showLocalFeatures,
  onToggleLocalFeatures,
  terrain3d,
  buildings3d,
  onToggleTerrain3d,
  onToggleBuildings3d,
  capability3D,
  effective3D,
}: Props) {
  const styles = listBaseStyles()
  const activeStyle = styles.find((item) => item.id === baseStyle) ?? styles[0]

  return (
    <details
      className="layers"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary aria-label={`Map style and layers (${activeStyle.label})`}>
        <Icon name="layers" />
        <span>{activeStyle.label} &amp; layers</span>
        <Icon name="down" size={16} />
      </summary>
      <div className="layer-options">
        <div className="layer-section">
          <p className="layer-heading" id="map-style-heading">Map style</p>
          <div className="style-grid" role="group" aria-labelledby="map-style-heading">
            {styles.map((style) => (
              <button
                key={style.id}
                type="button"
                className="style-choice"
                aria-pressed={baseStyle === style.id}
                title={style.description}
                onClick={() => onBaseStyle(style.id)}
              >
                <span>{style.label}</span>
                {style.onlineOnly ? <small>Online only</small> : null}
              </button>
            ))}
          </div>
          <p className="meta layer-desc">{activeStyle.description}</p>
        </div>

        <div className="layer-section" role="group" aria-label="Map overlays">
          <p className="layer-heading">Overlays</p>
          <button type="button" className="layer-toggle" aria-pressed={whLayer} onClick={onToggleWhLayer}>
            <Icon name="heritage" />World Heritage
          </button>
          {showParkToggle && (
            <button type="button" className="layer-toggle" aria-pressed={parkLayer} onClick={onToggleParkLayer}>
              <Icon name="park" />National parks
            </button>
          )}
          <button type="button" className="layer-toggle" aria-pressed={archLayer} onClick={onToggleArchLayer}>
            <Icon name="archaeology" />Archaeological sites
          </button>
          {archaeologyUnavailable ? (
            <p className="meta">Archaeology data unavailable</p>
          ) : null}
          {showRoadToggle && (
            <button type="button" className="layer-toggle" aria-pressed={roadLayer} onClick={onToggleRoadLayer}>
              <Icon name="road" />Driving roads
            </button>
          )}
          {showRoadToggle && roadsUnavailable ? (
            <p className="meta">Road data unavailable</p>
          ) : null}
          <button type="button" className="layer-toggle" aria-pressed={garageLayer} onClick={onToggleGarageLayer}>
            <Icon name="car" />Garages
          </button>
          {garagesUnavailable ? (
            <p className="meta">Garage data unavailable</p>
          ) : null}
          {showGravelToggle && (
            <button type="button" className="layer-toggle" aria-pressed={gravelLayer} onClick={onToggleGravelLayer}>
              <Icon name="route" />Gravel routes
            </button>
          )}
          {showGravelToggle && gravelUnavailable ? (
            <p className="meta">Gravel data unavailable</p>
          ) : null}
          <button type="button" className="layer-toggle" aria-pressed={trackLayer} onClick={onToggleTrackLayer}>
            <Icon name="track" />Race circuits
          </button>
          {tracksUnavailable ? (
            <p className="meta">Circuit data unavailable</p>
          ) : null}
          <button
            type="button"
            className="layer-toggle"
            aria-pressed={showLocalFeatures}
            onClick={onToggleLocalFeatures}
          >
            <Icon name="pin" />Entrances &amp; local access
          </button>
          {showParkToggle && parksUnavailable ? (
            <p className="meta">Park data unavailable</p>
          ) : showParkToggle && parksSourceLabel ? (
            <p className="meta">{parksSourceLabel}</p>
          ) : null}
        </div>

        <div className="layer-section" role="group" aria-label="Optional 3D view">
          <p className="layer-heading">3D view (optional)</p>
          <button
            type="button"
            className="layer-toggle"
            aria-pressed={effective3D.terrain}
            disabled={!capability3D.supported}
            onClick={onToggleTerrain3d}
          >
            <Icon name="park" />3D terrain
          </button>
          <button
            type="button"
            className="layer-toggle"
            aria-pressed={effective3D.buildings}
            disabled={!capability3D.supported}
            onClick={onToggleBuildings3d}
          >
            <Icon name="heritage" />3D buildings
          </button>
          {!capability3D.supported && capability3D.reason ? (
            <p className="meta">{capability3D.reason}</p>
          ) : effective3D.fallbackActive && effective3D.reason ? (
            <p className="meta">{effective3D.reason}</p>
          ) : terrain3d || buildings3d ? (
            <p className="meta">3D detail loads at closer zoom; switch off anytime for 2D.</p>
          ) : null}
        </div>
      </div>
    </details>
  )
}
