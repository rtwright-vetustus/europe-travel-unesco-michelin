# Wright Travel Guide

This local app maps UNESCO World Heritage sites in Europe and North America, and European national parks.

Do not deploy `dist/` as a public site. Protected Planet records must not be offered as a download.

## Setup

1. Install dependencies with `npm install`.
2. Build the World Heritage data with `npm run ingest`.
3. Copy `.env.example` to `.env`.
4. Set `ANAKIN_API_KEY`, `PROTECTED_PLANET_TOKEN`, and `EUROPEANA_API_KEY` in `.env`.
5. Build the park data with `npm run ingest:parks`.
6. Start the app with `npm run dev`.

Use `npm run ingest -- --refresh` to download the World Heritage source files again.
Use `npm run ingest:parks -- --refresh` to download the park source files again.

Pictures and trails need the Vite dev or preview server. A static build has no local API routes.

## Data

- Site names, countries, years, categories, danger status, and component coordinates come from the UNESCO Open Data Hub World Heritage List (`whc001`) at `https://data.unesco.org/explore/dataset/whc001/` under CC BY-SA 4.0.
- Missing coordinates are filled from Wikidata (CC0 1.0) or Wikipedia (CC BY-SA 4.0).
- Pictures come from Wikimedia Commons, with author and license shown on the site panel.
- Longer text comes from Wikipedia.
- Nearby restaurants and hotels come from the MICHELIN Guide through the Anakin Wire API at `https://anakin.io/catalog/guide-michelin-com`. The Vite server calls Anakin. The browser reads `/api/michelin/nearby`.
- National park facts and official geometry come from the Protected Planet API. The ingest keeps records in the Protected Planet Europe region, plus the United Kingdom.
- Fallback park outlines and selected-park trails come from OpenStreetMap through Overpass.
- Park pictures come from Europeana when the item rights allow reuse.

The app stores UNESCO facts in `public/data/sites.core.json` and pictures plus extracts in `public/data/sites.enrichment.json`. Each site is keyed by the UNESCO `id_number`. Guide lookups are cached under `data/raw/michelin/`.

Park facts are in `public/data/parks.core.json`. Official park geometry is in `public/data/parks.geojson`. Cluster points are in `public/data/parks.points.geojson`. OpenStreetMap outlines stay in `data/raw/osm/outlines.geojson`.

## Licenses

UNESCO World Heritage List metadata and coordinates come from the UNESCO Open Data Hub (`whc001`, `https://data.unesco.org/explore/dataset/whc001/`) under CC BY-SA 4.0 (`https://creativecommons.org/licenses/by-sa/4.0/`). Derived `public/data/sites.*` datasets are published under CC BY-SA 4.0, and each site panel links to the official page at `https://whc.unesco.org`. Unused UNESCO site photo URLs (`unescoImageUrl`) are excluded.

Wikidata is CC0. Wikipedia text is CC BY-SA 4.0. Commons files keep their own licenses. Map tiles come from OpenFreeMap, OpenMapTiles, and OpenStreetMap.

MICHELIN Guide pages allow personal, non-commercial viewing. Each listing links to the official Guide page. Do not treat the cached Guide fields as a public dataset.

Protected Planet data is for non-commercial use. The page shows the WDPCA citation with the ingest release month and year, and it offers no download of those records.

OpenStreetMap data is under the Open Database Licence. Credit `© OpenStreetMap contributors` and link to `https://www.openstreetmap.org/copyright`.

Europeana metadata is CC0. Each picture keeps the rights statement from its record.
