import { SPECIES } from '../data/species'
import { CROWN_OPACITY_LEAF_OFF, CROWN_OPACITY_LEAF_ON, DEFAULT_ASSUMPTIONS as A } from '../lib/assumptions'

const percent = (x: number) => `${+(x * 100).toFixed(1)}%`

const SOURCES = [
  { title: 'Texas A&M Forest Service: Texas Tested, Texas Tough: Live Oak', url: 'https://tfsweb.tamu.edu/?p=24265', used: 'Live oak full height (50 ft). The page gives a width of 100 ft; we use a more cautious 79 ft. It gives growth of up to 2.5 ft a year; our growth curve is slower, about 1.2 ft a year at its fastest.' },
  { title: 'Texas A&M Forest Service: Texas Tree Planting Guide, Live Oak', url: 'https://texastreeplanting.tamu.edu/Display_Onetree.aspx?tid=88', used: 'Live oak: green all year, rapid growth, moderate water, needs room, can develop surface roots, and oak wilt spreads by root grafts.' },
  { title: 'Univ. of Florida IFAS: Quercus virginiana fact sheet (ST564)', url: 'https://edis.ifas.ufl.edu/publication/ST564', used: 'Live oak size range (60–80 ft tall, 60–120 ft spread) as a cross-check.' },
  { title: 'City of Austin: Grow Green plant guide, Lacey oak', url: 'https://www.austintexas.gov/watershed-protection/plant-guide/oak-lacey', used: 'Lacey oak: 30 to 50 ft tall, 25 ft wide, very low water, slow growth, bare in winter, resistant to oak wilt, suited to small city yards. The model uses 35 ft tall and 25 ft wide.' },
  { title: 'Texas A&M Forest Service: Invasive plants in Central Texas', url: 'https://tfsweb.tamu.edu/?p=9718', used: 'Chinese pistache is on this list, so the app warns about it and suggests other trees first.' },
  { title: 'Donovan & Butry (2009), Arborist News 18(3): Properly placed shade trees reduce summertime electricity bills in Sacramento', url: 'https://research.fs.usda.gov/treesearch/34862', used: 'Utility bills from 460 homes: each m² of canopy within 12 m south of a house cut summer electricity by 1.68 kWh, and west-side canopy within 18 m by about 1.7 kWh. East trees had no effect; north trees raised use, a result the authors themselves doubt. The default cooling setting is calibrated to the west-side result, and an automatic test keeps it within 30% of it.' },
  { title: 'Simpson & McPherson (1996), Journal of Arboriculture: Potential of tree shade for reducing residential energy use in California', url: 'https://research.fs.usda.gov/download/treesearch/61736.pdf', used: 'West-side shade saves the most. One mature tree with a 25 ft crown cuts air-conditioning use by 2–8% (40–300 kWh). Crowns block 85% of sun in leaf and 30% when bare, which the model uses directly. Their simulation of a 24 ft west tree gives 180 kWh/yr, about 2.4× our measured-data default. That is an optimistic case: raise "Max cooling cut" under Assumptions to about 36% to match it.' },
  { title: 'US Bureau of Economic Analysis: Regional Price Parities by state, 2025', url: 'https://www.bea.gov/data/prices-inflation/regional-price-parities-state-and-metro-area', used: 'How prices differ between states. The goods level scales the price of the tree; the services level scales planting and upkeep.' },
  { title: 'EIA home electricity prices by state, January to September 2026, as listed by solar.com', url: 'https://www.solar.com/learn/how-much-does-electricity-cost/', used: 'The electricity price for each state (EIA Electric Power Monthly, table 5.6.B). A second site shows the same September figures.' },
  { title: 'Rainbow Gardens, San Antonio: native trees price list', url: 'https://shop.rainbowgardens.biz/collection/39', used: 'Live oak at $69.99 (5 gal), $164.99 (15 gal) and $349.99 (30 gal); cedar elm, chinquapin oak and Texas red oak at $164.99 (10 gal). One shop, seen December 2026.' },
  { title: 'LawnStarter: cost to plant a tree', url: 'https://www.lawnstarter.com/blog/cost/cost-to-plant-tree/', used: 'National cost ranges for planting a tree: $50 to $300 up to 6 ft tall, $200 to $700 up to 10 ft, $400 to $2,400 up to 20 ft. The article does not say clearly whether the tree itself is included. Our Texas totals for tree and planting sit inside these ranges.' },
]

/** Services the app asks about an address (see src/lib/api.ts, imagery.ts and terrain.ts). */
const DATA = [
  { title: 'USA Structures (Oak Ridge National Laboratory and FEMA)', url: 'https://gis-fema.hub.arcgis.com/pages/usa-structures', used: 'Building outlines across the US, many with a street address and some with a height. This is the first choice for the house you search.' },
  { title: 'OpenStreetMap', url: 'https://www.openstreetmap.org/copyright', used: 'Roads, street names, parks, water, mapped trees, and building outlines that the first source lacks or draws badly. Mapped by volunteers. © OpenStreetMap contributors.' },
  { title: 'US Census Bureau: TIGER roads', url: 'https://tigerweb.geo.census.gov/', used: 'Roads and street names, used only when OpenStreetMap gives none.' },
  { title: 'Esri World Imagery', url: 'https://goto.arcgis.com/maps/World_Imagery', used: 'The aerial photo. We also use it to line up outlines and roads, guess roof shapes, and find trees and pools. It can be a few years old.' },
  { title: 'Terrain Tiles on AWS', url: 'https://registry.opendata.aws/terrain-tiles', used: 'Ground height, for the gentle slopes in the 3D view. It is not used in the shade or money numbers.' },
  { title: 'Photon, by komoot', url: 'https://photon.komoot.io/', used: 'Address suggestions while you type. It searches OpenStreetMap data.' },
  { title: 'Nominatim', url: 'https://operations.osmfoundation.org/policies/nominatim/', used: 'Looks up the exact text you typed when you press Search without choosing a suggestion, at most one request per second. It also searches OpenStreetMap data.' },
]

const List = ({ items }: { items: typeof SOURCES }) => (
  <ul className="mt-2 space-y-2">
    {items.map(s => (
      <li key={s.url}><a className="font-medium text-emerald-800 underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a><div className="text-stone-600">{s.used}</div></li>
    ))}
  </ul>
)

export default function Sources() {
  return (
    <div className="prose-sm max-w-2xl space-y-6 break-words text-sm leading-relaxed text-stone-700">
      <section>
        <h3 className="text-base font-semibold text-stone-900">In short</h3>
        <p className="mt-1">We work out where the sun is, how big each tree will be each year, and how much of the house its shadow covers on summer and winter days. More summer shade means less air conditioning. More winter shade means a little more heating. We turn both into dollars and take away the cost of buying, planting and looking after the tree.</p>
        <p className="mt-2">With the default settings, the energy savings alone usually do not repay a tree within 30 years. People plant trees for comfort, looks, wildlife and property value as well, and none of those are in these figures.</p>
      </section>
      <details>
        <summary className="cursor-pointer text-base font-semibold text-stone-900">The method in detail</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          <li><b>Sun position.</b> The <a className="text-emerald-800 underline" href="https://github.com/mourner/suncalc" target="_blank" rel="noreferrer">SunCalc</a> library computes solar elevation and azimuth for your latitude and longitude, the date (the 21st of a month), and the hour. The time slider shows clock time, with the time zone and daylight saving taken from the address.</li>
          <li><b>Tree growth.</b> Height and canopy follow a growth curve for its species (a Chapman–Richards curve), <code>size(t) = planting + (mature − planting)·(1 − e<sup>−kt</sup>)²</code>. The rate <i>k</i> is set so each species covers a chosen share of its growth by year 30. Those shares are our assumptions.</li>
          <li><b>Shadow geometry.</b> Each crown is an ellipsoid centered at 65% of tree height. Points on its surface are projected onto the ground along the sun direction, and the shadow is their convex hull. This is a geometric approximation, not a botanical light model.</li>
          <li><b>Shade on the house.</b> The model takes the 21st of June, July and August, hourly from 10:00 to 18:00 solar time (sun highest at 12:00), with afternoons counting more. In Central Texas that is about 11:30 am to 7:30 pm on the clock. For winter it takes the 21st of December, January and February, 9:00 to 16:00 solar time. It measures how much of the building footprint is in shadow. Shadows that overlap are counted once. Crowns in leaf block {percent(CROWN_OPACITY_LEAF_ON)} of the sun and bare crowns {percent(CROWN_OPACITY_LEAF_OFF)}. "Plant at the best shade spot" tries points on a 5 ft grid around the house and keeps the one that saves the most net energy with this same model when the tree is 20 years old. It stays 15 ft from the wall (10 ft for species that stay under about 28 ft wide in 30 years), keeps clear of roads, driveways, other buildings and trees already there, stays inside the lot line, and declines when a tree would add almost nothing.</li>
          <li><b>Energy.</b> Cooling saved = home cooling use × maximum cut × summer shade index. Extra heating = home heating use × maximum increase × winter shade index.</li>
          <li><b>Money.</b> Costs are negative and benefits positive. Year 0 holds planting. Energy prices escalate and costs inflate each year. A tree that reaches its lifespan is replaced at today's cost, inflated. Net in today's dollars (NPV) = CF<sub>0</sub> + Σ CF<sub>t</sub> / (1 + r)<sup>t</sup>, where CF<sub>t</sub> is the money in or out in year t and r is how much less later money counts, per year (the discount rate). Payback is the first (interpolated) year the savings so far overtake the costs so far, without counting later money for less.</li>
          <li><b>Environment.</b> CO₂ = canopy area × uptake per unit of area. Rain caught = canopy area × annual rainfall × the share of rain the crown holds back. These are shown separately and <b>never added to NPV</b>, so nothing is counted twice.</li>
        </ol>
      </details>
      <section>
        <h3 id="how-we-price" className="text-base font-semibold text-stone-900">How we price trees</h3>
        <p className="mt-1">The price depends on three things:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li><b>Where you live.</b> We take the state from your address, or US averages if we cannot tell. Trees follow that state's price level for goods; planting and upkeep follow its price level for services; electricity uses its average home rate. Prices inside a state can differ a lot, and we do not know your city's.</li>
          <li><b>The species.</b> A 15-gallon tree in Texas: {SPECIES.map(s => `${s.name.toLowerCase().replace(/^(shumard|lacey|chinese)/, m => m[0].toUpperCase() + m.slice(1))} $${s.purchaseUSD}`).join(', ')}. Live oak follows a real price list in all three sizes. Cedar elm is close to the same shop's 10-gallon price; the others are our estimates. Planting is basic planting by a crew (digging, staking, mulch, watering in), and upkeep is meant for a young tree you look after yourself: a professional pruning would cost more. Both are our estimates.</li>
          <li><b>The nursery size.</b> Small (5 gal), medium (15 gal) and large (30 gal) pots cost about 0.4, 1 and 2.1 times the 15-gallon price, the steps one shop charges for live oak. A bigger tree gives shade sooner, but the lead shrinks as the trees grow. Planting labor by size (about 0.5, 1 and 3 times the medium figure) is our estimate.</li>
        </ul>
        <p className="mt-2">A local quote is always better. Under Assumptions you can set the planting cost and scale the tree price.</p>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Key default assumptions (Texas)</h3>
        <p className="mt-1">You can change every value in this first list in the Assumptions panel. Four things rest on a source below: the electricity price, the maximum cooling cut, the price levels of other states, and the live oak price. The rest are our own planning assumptions.</p>
        <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          <li>Electricity ${A.electricityPrice}/kWh, rising {percent(A.electricityEscalation)} a year</li>
          <li>Cooling use {A.baseCoolingKWh.toLocaleString()} kWh/yr, max cut {percent(A.maxCoolingReduction)}</li>
          <li>Heating use, as electricity, {A.baseHeatingKWh.toLocaleString()} kWh/yr, max increase {percent(A.maxHeatingPenalty)}</li>
          <li>Later money counts {percent(A.discountRate)} less per year; costs rise {percent(A.costInflation)} a year</li>
          <li>Planting a 15 gal tree ${A.installCostPerTree}, upkeep ${A.maintenancePerTreeYear} per tree a year × {Math.min(...SPECIES.map(s => s.maintenanceFactor))} to {Math.max(...SPECIES.map(s => s.maintenanceFactor))} by species</li>
          <li>Rainfall {(A.annualRainfallMM / 25.4).toFixed(0)} in/yr, CO₂ {(A.co2PerM2CanopyKg * 0.204816).toFixed(2)} lb per ft² of canopy a year</li>
        </ul>
        <p className="mt-2">Two more settings are fixed. How much sun a crown blocks ({percent(CROWN_OPACITY_LEAF_ON)} in leaf, {percent(CROWN_OPACITY_LEAF_OFF)} bare) comes from Simpson & McPherson below. The share of rain a crown holds back is our assumption, not a measured figure: {SPECIES.map(s => `${s.name} ${percent(s.interceptionFrac)}`).join(', ')}.</p>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Sources</h3>
        <List items={SOURCES} />
        <p className="mt-3 text-xs text-stone-600">Species facts with a source: {SPECIES.filter(s => s.verified.length).map(s => `${s.name}: ${s.verified.join(', ')}`).join('. ')}. All other species figures are our planning assumptions, as marked in the Compare tab.</p>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Map data</h3>
        <p className="mt-1">These free services are asked about an address when you search for it or open a link to it, and Photon while you type. The demo lot, its house and its neighborhood are made up.</p>
        <List items={DATA} />
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Known limitations</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>The savings are calculated from shade measured at ground level on the building footprint, because that is what the model was calibrated with. The "Sun blocked on roof" figure on the map is measured at roof height, where a shadow is shorter, so it can be lower. Wall and window shading, insulation, and AC efficiency are not modeled one by one.</li>
          <li>Building outlines come from USA Structures (a US government dataset) and OpenStreetMap (mapped by volunteers). They can be missing, out of date, or lack a wing or garage. When none is found, a dashed placeholder is used. In the 2D view, press "Edit outline" and drag the corners to fit your house.</li>
          <li>Property-value effects are excluded because we have not checked evidence that applies here.</li>
          <li>The 3D view is for orientation. Roof shapes are guessed from the aerial photo, neighboring houses are simplified, and the lot outline is an estimate from nearby buildings and roads, not the legal boundary. Existing trees are detected from the photo or mapped in OpenStreetMap. Their shade is not in the numbers; they only affect where "Plant at the best shade spot" can put a tree and the warnings about trees standing too close.</li>
          <li>The grain on roads, lawns, roofs and bark comes from photo scans of other places, not from this property: asphalt, roof slates and bark by <a className="text-emerald-800 underline" href="https://polyhaven.com" target="_blank" rel="noreferrer">Poly Haven</a> and grass by <a className="text-emerald-800 underline" href="https://ambientcg.com" target="_blank" rel="noreferrer">ambientCG</a>, all free to use (CC0).</li>
          <li>Tree prices, planting, upkeep and electricity follow the state in your address. Cooling and heating use and rainfall are our assumptions for a Texas home, and the species list is for Texas. They do not change with the address or the size of the house, so set your own energy use and rainfall in the Assumptions panel.</li>
          <li>Tree survival, storms, pests (such as oak wilt) and the effect of neighboring trees and buildings are not modeled.</li>
          <li>All results are modeled estimates, not measured results. A certified arborist should confirm species and placement, and you should call 811 before digging.</li>
        </ul>
      </section>
    </div>
  )
}
