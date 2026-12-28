import type { Site } from '../data/types'

type Props = {
  sites: Site[]
  selectedId: string
  onSelect: (id: string) => void
}

export function SiteList({ sites, selectedId, onSelect }: Props) {
  if (!sites.length) {
    return <p className="empty" style={{ padding: 16 }}>No sites match these filters. Clear search or filters to see the list again.</p>
  }

  return (
    <ul className="site-list">
      {sites.map((site) => (
        <li key={site.id}>
          <button
            type="button"
            aria-current={site.id === selectedId ? 'true' : undefined}
            onClick={() => onSelect(site.id)}
          >
            {site.image ? (
              <img
                className="thumb"
                src={site.image.value.thumbUrl}
                alt=""
                width={64}
                height={64}
                loading="lazy"
              />
            ) : (
              <span className="thumb" aria-hidden="true" />
            )}
            <span>
              <p className="site-name">{site.name}</p>
              <p className="meta">
                {site.states.join(', ')} · {site.category}
                {site.year ? ` · ${site.year}` : ''}
                {site.danger ? ' · In danger' : ''}
                {!site.mapped ? ' · Location unavailable' : ''}
              </p>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
