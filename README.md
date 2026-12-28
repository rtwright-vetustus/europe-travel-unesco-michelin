# World Heritage map for Europe and North America

This local app maps UNESCO World Heritage sites in the Europe and North America region.

## Setup

1. Install dependencies with `npm install`.
2. Build the site data with `npm run ingest`.
3. Copy `.env.example` to `.env`.
4. Set `ANAKIN_API_KEY` in `.env`.
5. Start the app with `npm run dev`.

Use `npm run ingest -- --refresh` to download the source files again.

## Data

- Site names, countries, years, categories, danger status, and coordinates come from the UNESCO World Heritage Centre XML list at `https://whc.unesco.org/en/list/xml`.
- Missing coordinates are filled from UNESCO DataHub, Wikidata, or Wikipedia.
- Pictures come from Wikimedia Commons, with author and license shown on the site panel.
- Longer text comes from Wikipedia.
- Nearby restaurants and hotels come from the MICHELIN Guide through the Anakin Wire API at `https://anakin.io/catalog/guide-michelin-com`. The Vite server calls Anakin. The browser reads `/api/michelin/nearby`.

The app stores UNESCO facts in `public/data/sites.core.json` and pictures plus extracts in `public/data/sites.enrichment.json`. Each site is keyed by the UNESCO `id_number`. Guide lookups are cached under `data/raw/michelin/`.

## Licenses

UNESCO World Heritage Centre material remains under UNESCO terms. Each site panel links to the official site page and to `https://whc.unesco.org`. The copyright notice is: Copyright © 1992 - 2026 UNESCO/World Heritage Centre. All rights reserved.

Wikidata is CC0. Wikipedia text is CC BY-SA 4.0. Commons files keep their own licenses. Map tiles come from OpenFreeMap, OpenMapTiles, and OpenStreetMap.

MICHELIN Guide pages allow personal, non-commercial viewing. Each listing links to the official Guide page. Do not treat the cached Guide fields as a public dataset.
