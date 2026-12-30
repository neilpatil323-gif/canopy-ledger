# PROJECT STATUS — Canopy Ledger (Plants hackathon 2026)
Last updated: 2026-12-22

## Completed (verified)
- Vite + React + TS + Tailwind v4 app; `npm run build` passes; `npx vitest run` → 20 tests pass.
- Engines (UI-independent, tested): solar position (SunCalc v2), species growth curve, ellipsoid-crown shadow geometry, shaded-fraction of building, 30-yr finance (NPV, payback, ROI, break-even), environmental estimates.
- Live services verified from Node (`LIVE=1 npx vitest run src/lib/api.live.test.ts`): Nominatim geocoding + Overpass building footprint; bad input gives readable errors.
- UI rendered and screenshotted in headless Edge (desktop): demo mode, map, trees, sliders, KPIs, two charts, tabs.
- Demo mode works with no API keys. No secrets exist in the code (no keys are used).

## Not yet verified
- Browser interaction (click-to-plant, dragging, address search in a real browser), mobile layout, console errors.
- Satellite imagery tiles (Esri World Imagery) — terms of use NOT yet reviewed.

## Known issues / honest findings
- **With evidence-calibrated defaults, cooling savings alone do NOT repay the trees** (demo: NPV ≈ −$2.7k over 30 yr; savings ≈ $60/yr per mature tree vs. $25–30/yr maintenance inflating). This follows from Donovan & Butry (2009): ~1.7 kWh per m² of west canopy. The model reports it truthfully. The pitch needs property value and environmental value, which need verified sources.
- Species data other than live oak are unverified planning assumptions (flagged in-app).
- CO₂ (1.0 kg/m²/yr) and rainfall-interception fractions are unverified assumptions.
- Default maintenance ($25/tree/yr), install ($150) and nursery prices are unverified assumptions.
- Google Maps NOT used (decision below).

## Decisions
- Leaflet + Esri imagery + Nominatim + Overpass instead of Google Maps: no key/billing, nothing to leak, demo works offline-of-keys. Google Maps does not provide building footprints anyway.
- Shade measured on building footprint (roof proxy); calibrated to measured utility-bill data, not just simulation.
- Environmental benefits are never added to homeowner NPV.
- Property value excluded until a source is read and verified.

## Deployment
Not deployed yet. `npm run build` → `dist/` is static (Vercel/Netlify/GitHub Pages).

## Next three actions
1. Verify property-value evidence (Donovan & Butry 2010; USFS) and i-Tree carbon/stormwater figures; add optional property-value input to NPV only if verified.
2. Source-check the 4 remaining species and costs (Texas A&M Tree Planting Guide pages, local nursery/utility pricing).
3. Browser test (click/drag/search/mobile), review Esri terms, deploy to Vercel.
