type Programme = {
  id: string
  title: string
  status: string
}

const PROGRAMMES: Programme[] = [
  { id: 'world-heritage', title: 'World Heritage List', status: 'Europe and North America are on this atlas.' },
  { id: 'global-list', title: 'Global List coverage', status: 'Not yet ingested. This atlas keeps the current Europe and North America visit loop.' },
  { id: 'tentative', title: 'Tentative List', status: 'Not yet ingested. Tentative List records stay outside this atlas until a rights-cleared ingest exists.' },
  { id: 'geoparks', title: 'UNESCO Global Geoparks', status: 'Not yet ingested. Geopark records stay outside this atlas until a rights-cleared ingest exists.' },
  { id: 'intangible', title: 'Intangible cultural heritage', status: 'Not yet ingested. Intangible heritage records stay outside this atlas until a rights-cleared ingest exists.' },
]

export function ProgrammesPanel() {
  return (
    <details className="programmes">
      <summary id="programmes-heading">UNESCO programmes</summary>
      <ul className="place-list">
        {PROGRAMMES.map((programme) => (
          <li key={programme.id}>
            <strong>{programme.title}</strong>
            <p className="meta">{programme.status}</p>
          </li>
        ))}
      </ul>
    </details>
  )
}
