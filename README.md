# Wright Travel Guide

Wright Travel Guide maps UNESCO World Heritage sites in Europe and North America, with optional private national park and travel lookup features kept behind a server-side API boundary.

## Public vs private data boundary

The repository is public and designed to deploy as a static public atlas on Vercel alongside server-side private API routes (`api/parks/[route].mjs` and `api/michelin/[route].mjs`).

### Public assets (`public/` and `dist/`)
Only cleared public atlas data is stored in `public/data/` and emitted into `dist/`:
- `public/data/sites.core.json`, `public/data/sites.geojson`, `public/data/components.geojson`, `public/data/ingest-report.json` — World Heritage site metadata and locator coordinates.
- `public/data/sites.enrichment.json` — Wikipedia extracts (CC BY-SA 4.0) and Wikimedia Commons photo metadata filtered to open, reusable licences (Public Domain, CC0, CC BY, CC BY-SA, FAL, GFDL) with author, licence, and source file URLs.

### Restricted / private data (excluded from `public/`, `dist/`, git, and offline packs)
The following sources are never committed to git, never written to `public/`, never copied into `dist/`, and must be excluded from any downloadable offline packs:
- **Protected Planet / WDPCA park records and geometry** (`parks/core.json`, `parks/polygons.geojson`, `parks/points.geojson`, `parks/report.json`): written only to private storage (`data/private/` locally or Vercel Blob/KV), never to `public/data/`. Protected Planet terms prohibit non-commercial redistribution, sub-licensing, and offering WDPCA records as downloads.
- **MICHELIN Guide caches** (`michelin/<siteId>.json`) and live Anakin Wire API lookups: stored only in private storage and accessed through `/api/michelin/*`. MICHELIN Guide material is personal, non-commercial viewing only; sign-in does not grant third-party redistribution rights.
- **Europeana park picture lookups** (`/api/parks/europeana`) and **park trail/outline caches** (`parks/osm-outlines.geojson`, `osm/trails/<parkId>.json`): served only through `/api/parks/*` using server-side keys and private storage.
- **Unlicensed or non-commercial/no-derivatives photos**: rejected during ingestion (`scripts/sources/commons.mjs` and `scripts/sources/europeana.mjs`).

A Vite build safeguard (`public-boundary-guard` in `vite.config.ts`) fails the build if restricted files appear in `public/` or `dist/` or if any server-side secret is prefixed with `VITE_`.

### Fail-closed API behaviour
- All `/api/parks/*` and `/api/michelin/*` routes return `Cache-Control: private, no-store, max-age=0` and `X-Robots-Tag: noindex, nofollow`.
- On hosted deployments (Vercel) and in `vite preview`, private routes **fail closed**:
  - HTTP `503` when private authentication (`PRIVATE_API_TOKEN` or `PRIVATE_SESSION_SECRET`) or hosted private storage is not configured.
  - HTTP `401` when authentication is configured and the request does not provide a valid bearer token (`Authorization: Bearer ...` / `x-private-access-token`) or signed `wtg_session` cookie.
- In local `vite dev`, loopback requests (`127.0.0.1` / `localhost` without forwarding headers) are permitted when no auth secret is set unless `PUBLIC_BOUNDARY_STRICT=1` is enabled.

## Local setup

1. Install dependencies with `npm install`.
2. Build or refresh the public World Heritage data with `npm run ingest` (or `npm run ingest -- --refresh`).
3. Start the public atlas locally with `npm run dev`.
4. Optional private local features (parks, Europeana pictures, MICHELIN Guide lookups):
   - Copy `.env.example` to `.env`.
   - Set `PROTECTED_PLANET_TOKEN`, `EUROPEANA_API_KEY`, and `ANAKIN_API_KEY` in `.env`.
   - Ingest European national parks into private storage (`data/private/`) with `npm run ingest:parks` (or `npm run ingest:parks -- --refresh`).

## Vercel deployment and environment variables

Deploying the public UNESCO atlas to Vercel requires **no environment variables** — static assets build cleanly into `dist/`, and private routes fail closed (`503`) while the UI stays functional.

To enable private API routes on Vercel, configure **server-side** environment variables in the Vercel project settings (never prefix any of these with `VITE_`):

| Variable | Scope | Purpose |
| --- | --- | --- |
| `PRIVATE_API_TOKEN` | Server only | Bearer / `x-private-access-token` secret for `/api/parks/*` and `/api/michelin/*`. |
| `PRIVATE_SESSION_SECRET` | Server only | HMAC-SHA256 signing secret for `HttpOnly` `wtg_session` cookies. |
| `PRIVATE_STORAGE_DRIVER` | Server only | `auto` (default), `vercel-blob`, `vercel-kv`, or `fs` (dev only). |
| `BLOB_READ_WRITE_TOKEN` | Server only | Vercel Blob token (private blobs) when using `vercel-blob`. |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Server only | Vercel KV / Upstash Redis REST credentials when using `vercel-kv`. |
| `ANAKIN_API_KEY` | Server only | Anakin Wire API key for `/api/michelin/nearby`. |
| `EUROPEANA_API_KEY` | Server only | Europeana API key for `/api/parks/europeana`. |
| `PROTECTED_PLANET_TOKEN` | Ingest CLI only | Protected Planet API v4 token for `npm run ingest:parks` (not needed at runtime). |
| `PUBLIC_BOUNDARY_STRICT` | Dev optional | Set to `1` to enforce fail-closed auth in local `vite dev`. |

## Verification

- `node --test tests/*.test.mjs` — runs area geometry, coordinate geography, public/private boundary, and atlas framing tests.
- `npm run lint` — runs `oxlint`.
- `npm run build` — runs `tsc -b`, `vite build`, and the public boundary build guard.

## Data sources and attribution

- **UNESCO Open Data Hub (`whc001`)**: World Heritage List site facts, criteria, danger status, and component coordinates from [`https://data.unesco.org/explore/dataset/whc001/`](https://data.unesco.org/explore/dataset/whc001/) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Derived `public/data/sites.*` datasets are published under CC BY-SA 4.0, unused UNESCO site photo URLs (`unescoImageUrl`) are excluded, and each site panel links to the official property page at `https://whc.unesco.org`.
- **Wikidata**: Coordinates and cross-links under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Wikipedia**: Site extracts under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with links to each source article.
- **Wikimedia Commons**: Site photos filtered to open, reusable licences; author, licence link, and Commons file URL are shown on each site panel.
- **OpenFreeMap / OpenMapTiles / OpenStreetMap**: Basemap tiles and local POI / trail queries. Map data `© OpenStreetMap contributors` ([ODbL](https://www.openstreetmap.org/copyright)), `© OpenMapTiles`, `OpenFreeMap`.
- **Protected Planet (WDPCA)** *(private only — excluded from public builds and offline packs)*: Non-commercial use only; no redistribution or download access. Displays the required UNEP-WCMC & IUCN citation with release month/year and link to `https://www.protectedplanet.net`.
- **MICHELIN Guide via Anakin** *(private/local only — excluded from public builds and offline packs)*: Personal, non-commercial viewing only; every listing links to `https://guide.michelin.com`.
- **Europeana** *(private API route)*: Metadata is CC0; images are filtered to `reusability=open` (Public Domain, CC0, CC BY, CC BY-SA) excluding `previewNoDistribute`, with provider, rights URL, and Europeana record link displayed.
