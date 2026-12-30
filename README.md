# Canopy Ledger

**What a tree is worth to your home, year by year.** Made for the Plant Technology Hackathon 2026.

**[Open the live demo](https://neilpatil323-gif.github.io/canopy-ledger/)**

Search your US address, see your house and street in 3D, plant trees, and watch their shade move across the house. Canopy Ledger then works out what that shade saves on cooling, what the trees cost, and how it adds up over 30 years.

## Try it in a minute

1. The page opens on a demo house that needs no address and no outside map services.
2. Pick a tree and click the lawn, or press **Plant at the best shade spot**.
3. Move the **Year**, **Date** and **Time of day** sliders, or press **Play day**, and watch the shade.
4. Scroll down for the costs, savings and environmental estimates.
5. Search a real address to see that house and its neighbors.

## How it works

- **House:** building outlines from USA Structures (ORNL/FEMA) and OpenStreetMap, fitted to the aerial photo. Roofs, doors, windows and driveways are drawn in and approximate.
- **Trees:** six species, each with its own growth, size and price.
- **Shade:** the sun's position on summer and winter days decides how much of the house each tree shades, year by year.
- **Money:** shade cuts cooling in summer and adds a little heating in winter. Those amounts are set against the tree, planting, upkeep and replacement.

## What to know about the numbers

- These are planning estimates, not measurements or financial advice.
- Energy savings alone often do not repay a tree. The app says so.
- Some inputs come from published sources and others are our own assumptions. Each one is labeled in [ASSUMPTIONS.md](ASSUMPTIONS.md), and the sources are in [RESEARCH_SOURCES.md](RESEARCH_SOURCES.md).
- Cooling, heating and rainfall defaults, and the tree species, are for Texas. You can change the inputs in the app.
- Trees that are already there are shown but not counted in the savings.

## Run it yourself

Needs [Node.js](https://nodejs.org). There are no API keys to set up.

```
npm install
npm run dev
```

Tests: `npx vitest run`. Production build: `npm run build`.

## Built with

React, TypeScript, Vite, Tailwind CSS, three.js, Leaflet, Recharts and SunCalc.

Data and services: USA Structures (ORNL/FEMA), OpenStreetMap contributors, Overpass, US Census TIGER, Nominatim, Photon, Esri World Imagery and AWS Terrain Tiles. Surface textures: Poly Haven and ambientCG (CC0).
