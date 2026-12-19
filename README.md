# Firn · Jungfrau Region ski touring map

A 3D map of Grindelwald, Interlaken, Lauterbrunnen and the Jungfrau region for planning ski tours:
a dark winter relief map, 3D lifts, trees and buildings, SAC ski touring routes, your own routes
with elevation profiles, slope steepness, and today's SLF avalanche bulletin.

**This is a planning tool.** Always check the current avalanche bulletin, the route description
and conditions on the day.

## Run it locally

```
npm install
npm run dev
```

Then open http://localhost:5173. Snow station readings only work when running locally (they
need the small forward in `vite.config.ts`).

## Data

- Terrain, aerial photos, maps, buildings, land cover and SAC routes: © swisstopo
- Avalanche bulletin and snow stations: © SLF
- Weather forecast: Open-Meteo
- Railways: © OpenStreetMap contributors
- 3D engine: CesiumJS

The map tiles in `public/` are built by the scripts in `scripts/` (see the `relief:*`,
`trees:*`, `buildings:*` and `models:*` commands in `package.json`).
