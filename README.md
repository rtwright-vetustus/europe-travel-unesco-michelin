# Wright Travel Guide

Wright Travel Guide maps UNESCO World Heritage sites in Europe and North America, with live MICHELIN Guide lookups served through `/api/michelin/*`. National parks, driving roads, and European gravel routes load without sign-in. Personal scores, notes, and rankings stay behind a signed-in session.

## Public vs private data boundary

The repository is public and designed to deploy as a static public atlas on Vercel alongside server-side API routes (`api/michelin/[route].mjs` for live Guide lookups, `api/parks/[route].mjs` for park data, `api/roads/[route].mjs` for driving roads, and `api/gravel/[route].mjs` for gravel routes).

### Public assets (`public/` and `dist/`)
Only cleared public atlas data is stored in `public/data/` and emitted into `dist/`:
- `public/data/sites.core.json`, `public/data/sites.geojson`, `public/data/components.geojson`, `public/data/ingest-report.json` — World Heritage site metadata and locator coordinates.
- `public/data/sites.enrichment.json` — Wikipedia extracts (CC BY-SA 4.0), Wikimedia Commons photo metadata filtered to open, reusable licences (Public Domain, CC0, CC BY, CC BY-SA, FAL, GFDL) with author, licence, and source file URLs, plus Wikidata era/culture/tier and Pleiades gazetteer enrichment.
- `public/data/archaeology.core.json`, `public/data/archaeology-report.json` — Prehistoric, Classical Greek, Roman, and other archaeological sites in Europe and North America from Wikidata (CC0), Pleiades (CC BY 3.0), OpenStreetMap (ODbL), and Wikipedia (CC BY-SA 4.0).
- `public/data/garages.core.json` — Independent directory of official Porsche centres and independent specialists. Coordinates come from OpenStreetMap via Nominatim, or Photon when Nominatim is unavailable. The listing is not affiliated with Porsche AG and is not a complete dealer list.
- `public/data/tracks.core.json`, `public/data/tracks.geojson`, `public/data/tracks-report.json` — 58 worldwide race circuits. Names, towns, lap lengths, and official websites are an independent public list. Coordinates come from Wikidata (CC0) and OpenStreetMap (ODbL). This atlas is not affiliated with Porsche AG.

### Restricted / private data (excluded from `public/`, `dist/`, git, and offline packs)
The following sources are never committed to git, never written to `public/`, never copied into `dist/`, and must be excluded from any downloadable offline packs:
- **Protected Planet / WDPCA park records and geometry** (`parks/core.json`, `parks/polygons.geojson`, `parks/points.geojson`, `parks/report.json`): written only to private storage (`data/private/` locally or Vercel Blob/KV), never to `public/data/`. The running app serves these records through `/api/parks/*` without sign-in. Protected Planet terms prohibit non-commercial redistribution, sub-licensing, and offering WDPCA records as downloads.
- **Driving roads** (`roads.core.json`, `roads.geojson`, `roads.points.geojson`, `roads-report.json`, `roads.notes.json`; served as `roads/core.json`, `roads/lines.geojson`, `roads/points.geojson`, `roads/report.json`, `roads/notes.json`): written only to private storage and served through `/api/roads/*`. Signed-out visitors receive names, routes, seasons, map geometry, GPX, and Google Maps links. Personal scores, notes, and rankings are included only for a signed-in session or API token. The source workbook stays out of git, `public/data`, and a public `dist/`. Missing road files leave an empty roads dataset and a non-blocking notice; sites, parks, and archaeology still load. Scores in the ranking are a personal opinion.
- **European gravel routes** (`gravel/core.json`, `gravel/lines.geojson`, `gravel/points.geojson`, `gravel/report.json`): written only to private storage and served through `/api/gravel/*`. Signed-out visitors receive catalogue rows, simplified display lines, and climate tables. Personal scores, notes, and rankings are included only for a signed-in session or API token. GPX, `img.js`, and the source CSV/xlsx stay out of git, `public/data`, `dist/`, and offline packs. Members-only ranks 1, 6, 32, and 34 keep the catalogue row and publisher link only. Missing gravel files leave an empty gravel dataset and a non-blocking notice; the rest of the atlas still loads. Display lines are simplified and are not for navigation.
- **MICHELIN Guide catalogue and caches** (`michelin/catalogue.json`, `michelin/<siteId>.json`, raw downloads in `data/raw/michelin-bulk/`): stored only in private storage, never written to `public/` or `dist/`, and never packed for offline download. The public atlas reads live Guide restaurants, accommodations, and tourism through `/api/michelin/*`. Each listing links to the official Guide, Tablet, or travel-guide page.
- **Europeana park picture lookups** (`/api/parks/europeana`) and **park trail/outline caches** (`parks/osm-outlines.geojson`, `osm/trails/<parkId>.json`): served through `/api/parks/*` using server-side keys and private storage.
- **Unlicensed or non-commercial/no-derivatives photos**: rejected during ingestion (`scripts/sources/commons.mjs` and `scripts/sources/europeana.mjs`).

A Vite build safeguard (`public-boundary-guard` in `vite.config.ts`) fails the build if restricted files appear in `public/` or `dist/` or if any server-side secret is prefixed with `VITE_`.

### API behaviour
- `/api/michelin/nearby` and `/api/michelin/cached` are public routes. They return `Cache-Control: private, no-store, max-age=0` and `X-Robots-Tag: noindex, nofollow`. They need hosted private storage. When `michelin/catalogue.json` is present, they answer from it with up to 8 restaurants and 5 accommodations per site and spend no Anakin credits. Without it, `ANAKIN_API_KEY` is needed when a cache miss requires a live Anakin lookup.
- `/api/michelin/area?lat=&lon=&km=` searches the catalogue around any point, up to 200 km. It returns the top 150 restaurants and 60 accommodations with full totals. It loads without sign-in. Deployments without a catalogue fall back to the per-site lookups.
- All `/api/parks/*`, `/api/roads/*`, and `/api/gravel/*` routes return `Cache-Control: private, no-store, max-age=0` and `X-Robots-Tag: noindex, nofollow`.
- `/api/parks/*`, `/api/roads/dataset`, `/api/roads/navigation`, `/api/roads/gpx`, and `/api/gravel/dataset` load without sign-in when hosted private storage is configured.
- Personal scores, notes, and rankings on `/api/roads/dataset` and `/api/gravel/dataset` are included only when the request provides a valid bearer token (`Authorization: Bearer ...` / `x-private-access-token`) or signed `wtg_session` cookie.
- On hosted deployments (Vercel) and in `vite preview`, these routes return HTTP `503` when hosted private storage is not configured.
- `/api/trips/*` and `/api/routes/*` still require a signed-in session.

## Local setup

1. Install dependencies with `npm install`.
2. Build or refresh the public World Heritage data with `npm run ingest` (or `npm run ingest -- --refresh`).
3. Build or refresh the archaeological sites dataset and UNESCO period/Pleiades/tier enrichment with `npm run ingest:archaeology` (no API keys required; caches raw downloads under `data/raw/`).
4. Build or refresh the public garage directory with `npm run ingest:garages` (Nominatim, with Photon fallback, 1 request/second, cache under gitignored `data/raw/garages/`).
5. Build or refresh the public race-circuit dataset with `npm run ingest:tracks` (or `npm run ingest:tracks -- --refresh`). The script reads `scripts/tracks-seed.json`, geocodes circuit points from Wikidata, and uses Nominatim only as a fallback. Cache lookups under `data/raw/tracks/`. Do not call those services from the running app.
6. Start the public atlas locally with `npm run dev`.
7. Optional local features:
   - Copy `.env.example` to `.env`.
   - Set `ANAKIN_API_KEY` in `.env` for live MICHELIN Guide lookups.
   - Set `PROTECTED_PLANET_TOKEN` and `EUROPEANA_API_KEY` for private park features.
   - Ingest European national parks into private storage (`data/private/`) with `npm run ingest:parks` (or `npm run ingest:parks -- --refresh`).
8. Optional private driving-roads ingest:
   - Copy `Europe top 100 driving roads.xlsx` to gitignored `data/raw/roads/`. The Windows source path is `C:\Users\rtwri\OneDrive - Vetustus\Documents\Travel\Europe top 100 driving roads.xlsx`. Do not commit the xlsx.
   - Run `npm run ingest:roads` (or `npm run ingest:roads -- --refresh`). The script reads workbook values, not formulas, geocodes `place, region, country` with Nominatim, and routes with via points on the public OSRM demo. After the 113 ranked workbook roads, ingest appends unranked extras from `scripts/roads-extras.json`.
   - Keep one thread, an identifying User-Agent, and at most 1 request/second to Nominatim and OSRM. Cache every lookup under `data/raw/roads/`. Do not call those public services from the running app.
   - Review `data/private/roads/report.json` for failed geocodes, failed routes, and km mismatches (absolute difference over 15 km or relative difference over 20%). Flagged roads stay in the list. A confident line is drawn only after the mismatch is resolved. Spreadsheet km is not replaced with the OSRM length.
   - Ingest also writes private `data/private/roads/navigation.json`. Rebuild that file from existing ingest output with `npm run build:roads-navigation`. The app serves Maps URLs and GPX downloads through `/api/roads/navigation` and `/api/roads/gpx`.
9. Optional private European gravel ingest:
   - Copy `European gravel routes.csv` and `Route site/data.js` into gitignored `data/raw/gravel/`. The Windows source folder is `C:\Users\rtwri\OneDrive - Vetustus\Documents\Travel\Gravel routes`. Do not commit the CSV, xlsx, `data.js`, `img.js`, `gravel.zip`, or GPX files.
   - Run `npm run ingest:gravel` (or `npm run ingest:gravel -- --refresh`). The script treats the CSV as the catalogue source of truth, joins `data.js` on rank, converts `[lat, lon]` lines to GeoJSON `[lon, lat]`, simplifies display lines, and keeps a short elevation profile for detail.
   - Unmapped starts are geocoded as `start, region, country` with Nominatim, then Photon (`https://photon.komoot.io/api/`) if Nominatim is blocked or unavailable. Keep one thread, the existing User-Agent, and at most 1 request/second. Cache lookups under `data/raw/gravel/`. Do not cache a Nominatim block as a miss. Do not call Nominatim or Photon from the running app. If a geocode fails, the list row stays and the marker is omitted.
   - Review `data/private/gravel/report.json` for geocode failures, join mismatches, and the zip GPX check. The zip is a private check only. The app does not offer gravel GPX download or bicycle routing.
10. Optional private MICHELIN Guide catalogue:
   - Set `ANAKIN_API_KEY` in `.env` and run `npm run ingest:michelin`. Each Anakin call costs one credit at any page size, so the script asks for 1,000 listings per call and downloads the whole guide. It refetches single countries only when paging drops results. A full download takes about 115 credits.
   - Every page is saved in `data/raw/michelin-bulk/pages/`, so a rerun resumes without paying twice. `--max-credits N` caps one run (default 150; use `0` to rebuild from saved pages). `--refresh` sets the saved pages aside and downloads everything again.
   - The search results carry no coordinates. The script places each town with GeoNames country files cached in `data/raw/geonames/`. Towns it cannot place are listed in `data/raw/michelin-bulk/report.json` and can be pinned in `scripts/michelin-geocode.mjs`.
   - Venue pins use coordinates from the official Guide or Tablet page, with a name-and-town lookup only when that page has no point. A listing that cannot be geocoded stays in the list without a pin. Town-centre points are never copied onto venues. `--skip-venue-geocode` builds the town catalogue only. `npm run geocode:michelin` fills venue coordinates on a catalogue that is already in private storage.
   - Nearby, area, and cached lookups return stored catalogue venue coordinates, or a point already saved in `michelin/venue-coords.json`. Those GET requests do not geocode and do not write the venue cache. A listing with no stored point stays in the list without a pin. Listings stay public without sign-in. The catalogue stays in private storage and is never written to `public/`.
   - The catalogue covers Europe, North and Central America, the Caribbean, and other countries with sites in the atlas. Listings elsewhere stay in `data/raw/michelin-bulk/world.json`.
   - The result is written to `michelin/catalogue.json` in private storage. To publish it to a hosted deployment, set `PRIVATE_STORAGE_DRIVER=vercel-blob` and `BLOB_READ_WRITE_TOKEN` and run `npm run ingest:michelin -- --max-credits 0`. The file is about 3 MB, so prefer Vercel Blob over KV. Servers pick up a new catalogue within 10 minutes.

## Archaeological sites and tiering

The archaeological sites layer covers Europe and North America and stays non-blocking if `public/data/archaeology.core.json` is absent. Every site receives two independent 1–5 scores and an overall tier:

- **Size score (1–5)**: derived from Wikidata area (`P2046`, unit-converted to hectares), OpenStreetMap polygon area, or a Wikidata `P31` class proxy (with an optional +1 Pleiades type boost).
- **Materiality score (1–5)**: derived from UNESCO World Heritage membership, Wikipedia sitelink counts, and national/scheduled heritage designations.
- **Tier (1–5)**: `round((sizeScore + materialityScore) / 2)`, with floors (`tier >= 4` for UNESCO sites, castles, ancient cities, archaeological landscapes, and limes) and caps (`tier = 1` for findspots and isolated portable finds).
- **Map & list behaviour**: the archaeology map layer defaults to **off** (`archLayer=0`). When enabled, zoom < 6 displays tiers 4–5, zoom 6–8.9 displays tiers 3–5, zoom ≥ 9 displays all tiers 1–5, marker radius scales with tier, and rows linked to a UNESCO World Heritage site (`unescoId`) are suppressed when the World Heritage layer is visible so overlapping places never draw duplicate markers. The list defaults to minimum tier 3 with a one-click control to reveal tiers 1–2.

## Vercel deployment and environment variables

Deploying the public UNESCO atlas to Vercel requires **no environment variables** — static assets build cleanly into `dist/`. Park, road, and gravel API routes return `503` until hosted private storage is configured, and the rest of the UI stays functional.

To enable live MICHELIN Guide lookups and park, road, and gravel routes on Vercel, configure **server-side** environment variables in the Vercel project settings (never prefix any of these with `VITE_`):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `PRIVATE_API_TOKEN` | Server only | Bearer / `x-private-access-token` secret that unlocks personal scores, notes, and rankings on `/api/roads/*` and `/api/gravel/*`. |
| `PRIVATE_SESSION_SECRET` | Server only | HMAC-SHA256 signing secret for `HttpOnly` `wtg_session` cookies. |
| `PRIVATE_STORAGE_DRIVER` | Server only | `auto` (default), `vercel-blob`, `vercel-kv`, or `fs` (dev only). |
| `BLOB_READ_WRITE_TOKEN` | Server only | Vercel Blob token (private blobs) when using `vercel-blob`. |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Server only | Vercel KV / Upstash Redis REST credentials when using `vercel-kv`. |
| `ANAKIN_API_KEY` | Server only | Anakin Wire API key for `npm run ingest:michelin`, and for `/api/michelin/nearby` when no catalogue is stored. |
| `EUROPEANA_API_KEY` | Server only | Europeana API key for `/api/parks/europeana`. |
| `PROTECTED_PLANET_TOKEN` | Ingest CLI only | Protected Planet API v4 token for `npm run ingest:parks` (not needed at runtime). |
| `PUBLIC_BOUNDARY_STRICT` | Dev optional | Set to `1` to enforce fail-closed auth in local `vite dev`. |

## Verification

- `node --test tests/*.test.mjs` — runs area geometry, coordinate geography, public/private boundary, and atlas framing tests.
- `npm run lint` — runs `oxlint`.
- `npm run build` — runs `tsc -b`, `vite build`, and the public boundary build guard.

## Data sources and attribution

- **UNESCO Open Data Hub (`whc001`)**: World Heritage List site facts, criteria, danger status, and component coordinates from [`https://data.unesco.org/explore/dataset/whc001/`](https://data.unesco.org/explore/dataset/whc001/) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Derived `public/data/sites.*` datasets are published under CC BY-SA 4.0, unused UNESCO site photo URLs (`unescoImageUrl`) are excluded, and each site panel links to the official property page at `https://whc.unesco.org`.
- **Wikidata**: Archaeological site records, coordinates, periods, cultures, classes, areas, and cross-links under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Pleiades**: Ancient place titles, attested/romanized names, place types, and connected places from the [Pleiades](https://pleiades.stoa.org) community (Ancient World Mapping Center, Institute for the Study of the Ancient World, Stoa Consortium, and contributors) under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Wikipedia**: Site extracts and article links under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with links to each source article.
- **Wikimedia Commons**: Site photos filtered to open, reusable licences; author, licence link, and Commons file URL are shown on each site panel.
- **OpenFreeMap / OpenMapTiles / OpenStreetMap**: Basemap tiles, archaeological footprint areas and fill records, and local POI / trail queries. Map data `© OpenStreetMap contributors` ([ODbL](https://www.openstreetmap.org/copyright)), `© OpenMapTiles`, `OpenFreeMap`.
- **Protected Planet (WDPCA)** *(served through `/api/parks/*`; excluded from `public/`, `dist/`, and offline packs)*: Non-commercial use only; no redistribution or download access. Displays the required UNEP-WCMC & IUCN citation with release month/year and link to `https://www.protectedplanet.net`.
- **MICHELIN Guide via Anakin** *(`/api/michelin/*` lookups — catalogue and caches excluded from public builds and offline packs)*: Restaurants, accommodations, and tourism listings link to `https://guide.michelin.com`, the official Tablet hotel page, or the city travel-guide page.
- **GeoNames**: Town coordinates used to place MICHELIN Guide listings, from [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Europeana** *(private API route)*: Metadata is CC0; images are filtered to `reusability=open` (Public Domain, CC0, CC BY, CC BY-SA) excluding `previewNoDistribute`, with provider, rights URL, and Europeana record link displayed.
- **Driving roads** *(served through `/api/roads/*`; excluded from public builds and offline packs)*: Names, routes, season flags, GPX, and Google Maps links load without sign-in. Opinion scores, rankings, and trip notes from a local workbook appear after sign-in. Place names are resolved with [Nominatim](https://nominatim.org/) and driving lines with the public [OSRM](https://project-osrm.org/) demo during ingest only. The running app does not call those services. Keep one thread, an identifying User-Agent, and at most 1 request per second. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright); see [openstreetmap.org/fixthemap](https://www.openstreetmap.org/fixthemap).
- **European gravel routes** *(served through `/api/gravel/*`; excluded from public builds and offline packs)*: Catalogue rows and simplified display lines load without sign-in. Opinion scores, rankings, and personal notes appear after sign-in. Publisher tracks and photos belong to the route publishers. The atlas does not copy photos or GPX files. Unmapped starts are resolved with [Nominatim](https://nominatim.org/) during ingest only. Display lines are simplified and are not for navigation.
