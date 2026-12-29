import type { HeritageCollection } from '../data/collections'

type Props = {
  collections: HeritageCollection[]
  activeId: string
  onOpen: (collection: HeritageCollection | null) => void
}

export function CollectionsBar({ collections, activeId, onOpen }: Props) {
  if (!collections.length) return null
  return (
    <div className="collections" role="group" aria-label="Curated collections">
      {collections.map((collection) => (
        <button
          key={collection.id}
          type="button"
          aria-pressed={activeId === collection.id}
          onClick={() => onOpen(activeId === collection.id ? null : collection)}
        >
          {collection.title}
        </button>
      ))}
    </div>
  )
}
