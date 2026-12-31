# PROJECT STATUS: Canopy Ledger (Plant Technology Hackathon 2026)
Last updated: 2026-12-30

## Checked
- `npm run build`, type check and lint pass; `npx vitest run`: 259 tests pass, 3 live-service tests are skipped by default (`LIVE=1` runs them).
- Clicked through in Microsoft Edge (automated, desktop and phone-sized windows): planting, dragging, undo, removing, tree sizes, address search, 2D and 3D, satellite look, Compare, Sources.
- Real addresses tried: Plano TX, Los Altos CA, Gilbert AZ.
- No API keys are used, and none are in the code.

## Not checked
- Real phones, Safari, Firefox, screen readers.
- Esri World Imagery terms of use have not been reviewed.

## Honest findings
- **Energy savings alone do not repay the trees** with the default figures (demo: about $583 saved against $3,050 spent over 30 years). The app says so. Comfort, property value and environmental benefits are not counted in that result.
- Most species figures other than live oak are planning assumptions, and are marked as such in the app.
- Outside Texas, prices follow the state, but cooling, heating and rainfall stay at Texas values until the user changes them. The app shows a notice.
- House outlines come from public data and can miss a wing or a garage. Roofs, doors, windows and driveways are approximate.
- Existing trees and neighbouring houses are shown only. They do not change the savings.

## Decisions
- Free public data instead of Google Maps: no key and no billing.
- Shade is measured on the house footprint and calibrated to measured utility-bill data (Donovan & Butry 2009).
- Environmental benefits are never added to the homeowner's result.
- Property value is left out until a source has been read and verified.
