# Research sources (only sources actually read)

| Source | URL | Finding used | Units / geography | Limits |
|---|---|---|---|---|
| Donovan & Butry (2009), Arborist News 18(3):71-73 (USFS) | https://research.fs.usda.gov/treesearch/34862 (PDF read) | Per m² canopy: south ≤12 m: −1.68 kWh; west ≤18 m: ≈−1.7 kWh summer electricity; east: no effect; north ≤6 m: +1.59 kWh (authors suspect anomaly). Avg west+south cut ≈5.2%. | Summer kWh, Sacramento CA, 460 homes | Authors warn against extrapolating; CA climate. |
| Simpson & McPherson (1996), J. Arboriculture | https://research.fs.usda.gov/download/treesearch/61736.pdf (PDF read) | West shade best; one mature ~25 ft crown tree cuts AC 2–8% (40–300 kWh); crowns block 85% in leaf, 30% leaf-off; 24 ft 15-yr west tree ≈180 kWh (simulation). | kWh/yr, California simulation | Simulation; 1996. |
| TFS "Texas Tested, Texas Tough" live oak | https://tfsweb.tamu.edu/?p=24265 (read) | Live oak 50 ft × 100 ft; growth up to 2.5 ft/yr | ft | The same page also calls it "relatively slow-growing". |
| TFS Texas Tree Planting Guide, live oak | https://texastreeplanting.tamu.edu/Display_Onetree.aspx?tid=88 (read) | Large, evergreen, rapid, moderate water, needs room, can develop surface roots, oak wilt spreads by root grafts | qualitative | No numeric size/lifespan on page. |
| UF IFAS ST564 | https://edis.ifas.ufl.edu/publication/ST564 (search excerpt only) | 60–80 ft tall, 60–120 ft spread | ft | Florida; cross-check only. |
| Nominatim usage policy | https://operations.osmfoundation.org/policies/nominatim/ (search excerpt) | No autocomplete, ≤1 req/s | – | Re-read before launch. |
| City of Austin plant guide, Lacey oak | https://www.austintexas.gov/watershed-protection/plant-guide/oak-lacey (read) | Native; mature height and spread, slow growth, very low water | ft, Austin TX | Price and lifespan are assumptions. |
| Texas A&M Forest Service, Invasive Plants in Central Texas | https://tfsweb.tamu.edu/?p=9718 (read) | Chinese pistache is listed as invasive: "It can spread quickly and displace native plants." | Central Texas | |
| Native Plant Society of Texas | https://www.npsot.org/posts/invasive-plant/pistacia-chinensis/ (search excerpt only) | Chinese pistache spreads into natural areas | Texas | Cross-check only. |
| BEA Regional Price Parities 2025, by state | https://apps.bea.gov/regional/zip/SARPP.zip (data file read) | Goods and other-services price levels for 50 states and DC | US = 100 | State averages, all goods, not nursery stock. |
| solar.com reprint of EIA table 5.6.B | https://www.solar.com/learn/how-much-does-electricity-cost/ (read) | Home electricity price by state, Jan to Sep 2026 | cents/kWh | Reprint; September column matches shinymodern.com for every state. 2026 is preliminary. |
| Rainbow Gardens, San Antonio | https://shop.rainbowgardens.biz/collection/39 (read) | Live oak $69.99 / $164.99 / $349.99 for 5 / 15 / 30 gal; cedar elm $164.99 (10 gal) | USD, Dec 2026 | One shop. |
| LawnStarter, cost to plant a tree | https://www.lawnstarter.com/blog/cost/cost-to-plant-tree/ (read) | Cost to plant: $50-300 to 6 ft, $200-700 to 10 ft, $400-2,400 to 20 ft | USD, national | Commercial site. Does not say clearly whether the tree is included. |

## Data services the app calls (not studies)

| Service | Used for |
|---|---|
| USA Structures, ORNL and FEMA (ArcGIS feature service) | Building outlines, addresses, heights |
| OpenStreetMap, through public Overpass servers | Roads, names, parks, water, mapped trees, more building outlines |
| US Census TIGERweb | Roads, only when OpenStreetMap gives none |
| Esri World Imagery | Aerial photo, and what is detected from it (roof shapes, trees, pools) |
| AWS Terrain Tiles (Terrarium) | Ground height in the 3D view only |
| Photon (komoot) | Address suggestions |
| Nominatim | Address lookup on Search |

## Still to research / verify (do NOT present as fact until done)
- Cedar elm, Shumard oak, Bur oak, Chinese pistache: size, growth, lifespan, price (TFS Tree Planting Guide / AgriLife).
- i-Tree / USFS Community Tree Guide: CO₂ and stormwater per tree for a Texas-like climate (PSW-GTR-199 returned HTTP 403).
- Property-value effect of trees (Donovan & Butry 2010, Portland) — read the paper first.
- Rain interception fractions by species (14 to 22% are assumed).
- Typical cooling kWh for Central Texas homes.
- Esri World Imagery terms; Overpass fair-use limits; Microsoft building footprints licence (alternative footprint source).
