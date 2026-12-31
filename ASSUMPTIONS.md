# Assumptions (defaults in `src/lib/assumptions.ts`, species in `src/data/species.ts`)

Legend: **S** = backed by a source in RESEARCH_SOURCES.md, **A** = planning assumption (unverified).

| Parameter | Default | Status | Rationale |
|---|---|---|---|
| Max cooling cut (fully shaded roof) | 15% | S (calibrated) | Chosen so a 15-yr live oak with its trunk 4 m west of a 16×12 m house gives ≈1.7 kWh/m² canopy (Donovan & Butry); a unit test enforces ±30%. Simpson & McPherson's simulation gives ~2.4× more. |
| Home cooling use | 4,000 kWh/yr | A | Needs Texas data (EIA RECS). |
| Heating penalty (fully shaded) | 10% of 1,500 kWh | A | Direction supported by Simpson & McPherson; magnitude assumed. |
| Leaf-on / leaf-off crown opacity | 85% / 30% | S | Simpson & McPherson. |
| Crown shape | ellipsoid centered at 65% of tree height, 70% of the height tall | A | Geometric approximation. |
| Shade hours | 21st of Jun, Jul, Aug, 10:00–18:00 solar time, weights 0.3, 0.5, 0.7, 1, 1.2, 1.3, 1.2, 1, 0.7; 21st of Dec, Jan, Feb, 9:00–16:00 solar time, equal weights | A | Cooling load peaks in the afternoon. In Central Texas 10:00–18:00 solar is about 11:30 am to 7:30 pm on the clock in summer. |
| Electricity price | by state (Texas $0.16/kWh), +2%/yr | S (reprint) | EIA table 5.6.B, Jan to Sep 2026, read on solar.com because EIA's own page refused my automated request (I did not work around that); a later review read EIA's page and found the same figures within about a cent (Texas 16.0, California 32.4). The +2% is assumed. |
| Discount rate / cost inflation | 5% / 2.5% | A | Nominal; user adjustable. |
| Planting / maintenance | $150 for a 15 gal tree / $25 per tree-yr in Texas; other states × BEA services price level | A (base), S (state scaling) | Small ×0.5 and large ×3 planting labor are assumed (large is about $450: a Houston nursery quoted $941 for a 30-gal Shumard installed, tree included). This is basic planting by a crew; a medium tree totals $310 to $335, inside LawnStarter's national $200 to $700 range (the article does not say clearly whether the tree is included) but below its Houston average. Upkeep is multiplied by 0.9 to 1.2 by species. $25/yr fits a young tree you look after yourself; professional trimming of a grown tree runs about $45 to $150/yr. |
| Nursery prices | $160 to $185 (15 gal, Texas); 5 gal ×0.42, 30 gal ×2.12; other states × BEA goods price level | live oak S (one shop, all three sizes); cedar elm near that shop's 10-gal price; others A | Replace with a local quote. |
| Starting height, crown width | 1.5 / 3 / 4 m tall, 0.6 / 1.2 / 1.8 m wide for 5 / 15 / 30 gal | A | |
| Species size, growth, lifespan | see species.ts | live oak height and Lacey oak size S; others A | Live oak crown is 24 m (79 ft): Texas A&M gives 100 ft, UF 60 to 120 ft. Our live oak grows at most about 1.2 ft/yr; Texas A&M gives up to 2.5. |
| End of life | replaced in that year at the same size, today's price plus cost inflation | method | Only matters when the lifespan is shorter than the years looked ahead. |
| CO₂ uptake | 1.0 kg/m² canopy/yr | A | Needs i-Tree/USFS value. |
| Rainfall / interception | 860 mm; live oak 22%, cedar elm, Shumard oak and bur oak 15%, Lacey oak and Chinese pistache 14% | A | No source read yet. |
| Solar time | local mean solar time | method | Ignores equation of time (±16 min). |
| Shade metric | building footprint | method | Roof proxy; walls not modeled. |
| Best shade spot | searched on a grid | method | Clear of the house wall, the lot line, roads, other buildings and existing trees; trees you place are kept at least 6 m and 0.48 × their combined crown widths apart (crowns at 20 years). Existing trees limit where a tree fits but do not add shade to the numbers. |
| "Saves / costs" per tree | whole plan minus the plan without that tree | method | Two trees that shade the same wall each show less than they would alone. |
| Species with a warning | Chinese pistache | S | Suggested only when no other species fits, and always labelled. |

