# Architecture

Static client-side app (Vite, React, TypeScript, Tailwind v4, three.js, Leaflet, Recharts, SunCalc). No backend, no API keys.

```
src/App.tsx                 page, property and tree state, undo, shareable link

Calculations (src/lib)
  geo, solar, clock         local metric frame, sun position, local clock time
  growth, shade, simulate   tree growth, crown shadows, year-by-year simulation
  finance, pricing          cash flows, NPV, payback; tree prices by state and size
  assumptions               adjustable defaults
  spots                     best planting spot search

Property data (src/lib)
  api, loadProperty         address search, building outlines, roads, surroundings
  imagery, photoFit         aerial photo; fitting outlines and roads to it
  trees, existingTrees      trees detected in the photo (display only)
  lotEstimate, terrain      estimated lot line, ground height
  background, photoWorker   heavy work in Web Workers

Screens (src/components)
  Lot3D, scene3d            3D view and what is in it
  house3d, tree3d, roads3d, yard3d, surfaces   our own 3D models and textures
  MapView                   2D map
  Results                   Dashboard + Environment, loaded separately
  SpeciesCompare, Sources, AssumptionsPanel, AddressSearch

src/data/species.ts         tree species, with verified/assumed flags
```

Calculations are pure and covered by tests next to them (`*.test.ts`). Run: `npm run dev`, `npx vitest run`, `npm run build`.
