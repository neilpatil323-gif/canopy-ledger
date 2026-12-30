# Architecture

Static client-side app (Vite + React + TS + Tailwind v4, Leaflet, Recharts, SunCalc). No backend, no API keys.

```
src/lib/geo.ts          metric local frame, polygon utils
src/lib/solar.ts        sun elevation/azimuth, shadow vector
src/lib/growth.ts       species growth curve, replacement ageing
src/lib/shade.ts        ellipsoid-crown shadow polygon, shaded fraction (no double counting)
src/lib/simulate.ts     year-by-year simulation (shade indices, CO2, stormwater); map shadows
src/lib/finance.ts      cash flows, NPV, payback, ROI, break-even
src/lib/assumptions.ts  adjustable defaults
src/lib/api.ts          Nominatim geocode (on submit only), Overpass footprints, caching
src/data/species.ts     5 species with verified/assumed flags
src/components/*        MapView, Dashboard, Environment, AssumptionsPanel, SpeciesCompare, Sources
```
Calculations are pure and covered by `src/lib/engine.test.ts`. Run: `npm run dev`, `npx vitest run`, `npm run build`.
