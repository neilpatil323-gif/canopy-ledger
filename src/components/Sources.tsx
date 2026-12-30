import { SPECIES } from '../data/species'
import { DEFAULT_ASSUMPTIONS as A } from '../lib/assumptions'

const SOURCES = [
  { title: 'Texas A&M Forest Service: Texas Tested, Texas Tough: Live Oak', url: 'https://tfsweb.tamu.edu/?p=24265', used: 'Live oak mature size (50 ft tall × 100 ft wide) and growth rate (up to 2.5 ft/yr).' },
  { title: 'Texas A&M Forest Service: Texas Tree Planting Guide, Live Oak', url: 'https://texastreeplanting.tamu.edu/Display_Onetree.aspx?tid=88', used: 'Live oak: evergreen, rapid growth, moderate water, needs room, oak wilt spreads by root grafts.' },
  { title: 'Univ. of Florida IFAS: Quercus virginiana fact sheet (ST564)', url: 'https://edis.ifas.ufl.edu/publication/ST564', used: 'Live oak size range (60–80 ft tall, 60–120 ft spread) as a cross-check.' },
  { title: 'City of Austin: Grow Green plant guide, Lacey oak', url: 'https://www.austintexas.gov/watershed-protection/plant-guide/oak-lacey', used: 'Lacey oak: 30 to 50 ft tall, 25 ft wide, very low water, slow growth, bare in winter, resistant to oak wilt, suited to small city yards.' },
  { title: 'Texas A&M Forest Service: Invasive plants in Central Texas', url: 'https://tfsweb.tamu.edu/?p=9718', used: 'Chinese pistache is on this list, so the app warns about it and suggests other trees first.' },
  { title: 'Donovan & Butry (2009), Arborist News 18(3): Properly placed shade trees reduce summertime electricity bills in Sacramento', url: 'https://research.fs.usda.gov/treesearch/34862', used: 'Utility bills from 460 homes: each m² of canopy within 12 m south of a house cut summer electricity by 1.68 kWh, and west-side canopy within 18 m by about 1.7 kWh. East trees had no effect; north trees raised use. The default cooling setting is calibrated to this measured result, and an automatic check keeps it there.' },
  { title: 'Simpson & McPherson (1996), Journal of Arboriculture: Potential of tree shade for reducing residential energy use in California', url: 'https://research.fs.usda.gov/download/treesearch/61736.pdf', used: 'West-side shade saves the most. One mature tree with a 25 ft crown cuts air-conditioning use by 2–8% (40–300 kWh). Crowns block 85% of sun in leaf and 30% when bare, which the model uses directly. Their simulation of a 24 ft west tree gives 180 kWh/yr, about 2.4× our measured-data default. That is an optimistic case: raise "Max cooling cut" to about 35% to match it.' },
  { title: 'US Bureau of Economic Analysis: Regional Price Parities by state, 2025', url: 'https://www.bea.gov/data/prices-inflation/regional-price-parities-state-and-metro-area', used: 'How prices differ between states. The goods level scales the price of the tree; the services level scales planting and upkeep.' },
  { title: 'EIA home electricity prices by state, January to September 2026, as listed by solar.com', url: 'https://www.solar.com/learn/how-much-does-electricity-cost/', used: 'The electricity price for each state (EIA Electric Power Monthly, table 5.6.B). A second site shows the same September figures.' },
  { title: 'Rainbow Gardens, San Antonio: native trees price list', url: 'https://shop.rainbowgardens.biz/collection/39', used: 'Live oak at $69.99 (5 gal), $164.99 (15 gal) and $349.99 (30 gal); cedar elm, chinquapin oak and Texas red oak at $164.99 (10 gal). One shop, seen December 2026.' },
  { title: 'LawnStarter: cost to plant a tree', url: 'https://www.lawnstarter.com/blog/cost/cost-to-plant-tree/', used: 'National ranges for tree and planting together: $50 to $300 up to 6 ft tall, $200 to $700 up to 10 ft, $400 to $2,400 up to 20 ft. Our totals sit inside these.' },
  { title: 'OSM Foundation: Nominatim usage policy', url: 'https://operations.osmfoundation.org/policies/nominatim/', used: 'Address lookup (Nominatim) runs only when you press Search, at most one request per second, with results cached. Suggestions as you type come from Photon, a separate OpenStreetMap-based service.' },
]

export default function Sources() {
  return (
    <div className="prose-sm max-w-3xl space-y-6 text-sm leading-relaxed text-stone-700">
      <section>
        <h3 className="text-base font-semibold text-stone-900">In short</h3>
        <p className="mt-1">We work out where the sun is, how big each tree will be each year, and how much of the house its shadow covers on summer afternoons and winter days. More summer shade means less air conditioning. More winter shade means a little more heating. We turn both into dollars and take away the cost of buying, planting and looking after the tree.</p>
        <p className="mt-2">For most yards the energy savings alone do not repay a tree. That is what measured electricity bills show too. People plant trees for comfort, looks, wildlife and property value as well, and none of those are in these figures.</p>
      </section>
      <details>
        <summary className="cursor-pointer text-base font-semibold text-stone-900">The method in detail</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          <li><b>Sun position.</b> The <a className="text-emerald-800 underline" href="https://github.com/mourner/suncalc" target="_blank" rel="noreferrer">SunCalc</a> library computes solar elevation and azimuth for your latitude and longitude, the date, and the hour. The slider shows ordinary clock time, with the time zone and daylight saving taken from the address.</li>
          <li><b>Tree growth.</b> Height and canopy follow a growth curve for its species (a Chapman–Richards curve), <code>size(t) = planting + (mature − planting)·(1 − e<sup>−kt</sup>)²</code>. The rate <i>k</i> is set so each species reaches its stated fraction of mature size by year 30.</li>
          <li><b>Shadow geometry.</b> Each crown is an ellipsoid centered at 65% of tree height. Points on its surface are projected onto the ground along the sun direction, and the shadow is their convex hull. This is a geometric approximation, not a botanical light model.</li>
          <li><b>Shade on the house.</b> For representative summer days (June, July, August, 10:00–18:00, afternoons weighted higher) and winter days (December, January, February), the model measures how much of the building footprint is in shadow. Shadows that overlap are counted once. Leaf-off deciduous crowns block 30% of sun and leafy crowns block 85%. "Plant at the best shade spot" tries points on a 5 ft grid around the house and keeps the one that saves the most net energy with this same model when the tree is 20 years old. It stays 15 ft from the wall (10 ft for species under about 28 ft wide), keeps clear of trees already there, and declines when a tree would add almost nothing.</li>
          <li><b>Energy.</b> Cooling saved = home cooling use × maximum cut × summer shade index. Extra heating = home heating use × maximum increase × winter shade index.</li>
          <li><b>Money.</b> Costs are negative and benefits positive. Year 0 holds planting. Energy prices escalate and costs inflate each year. A tree that reaches its lifespan is replaced at today's cost, inflated. <code>NPV = CF₀ + Σ CFₜ/(1+r)ᵗ</code>. Payback is the first (interpolated) year the undiscounted cumulative cash flow turns non-negative. ROI = net cash at the horizon ÷ upfront cost.</li>
          <li><b>Environment.</b> CO₂ = canopy area × uptake per unit of area. Rain caught = canopy area × annual rainfall × species interception fraction. These are shown separately and <b>never added to NPV</b>, so nothing is counted twice.</li>
        </ol>
      </details>
      <section>
        <h3 id="how-we-price" className="text-base font-semibold text-stone-900">How we price trees</h3>
        <p className="mt-1">The price depends on three things:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li><b>Where you live.</b> We take the state from your address. Trees follow that state's price level for goods; planting and upkeep follow its price level for services; electricity uses its average home rate. Prices inside a state can differ a lot, and we do not know your city's.</li>
          <li><b>The species.</b> A 15-gallon tree in Texas: {SPECIES.map(s => `${s.name.toLowerCase().replace(/^(shumard|lacey|chinese)/, m => m[0].toUpperCase() + m.slice(1))} $${s.purchaseUSD}`).join(', ')}. Live oak follows a real price list in all three sizes. Cedar elm is close to the same shop's 10-gallon price; the others are our estimates. Planting is basic planting by a crew (digging, staking, mulch, watering in), and upkeep is the cost of a young tree you look after yourself: professional pruning of a grown tree costs more.</li>
          <li><b>The nursery size.</b> Small, medium and large pots cost about 0.4, 1 and 2.1 times the 15-gallon price. A bigger tree gives shade sooner, but the lead shrinks as the trees grow. Planting labor by size (about 0.5, 1 and 3 times the medium figure) is our estimate.</li>
        </ul>
        <p className="mt-2">A local quote is always better. Put it in under Assumptions.</p>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Key default assumptions (Texas)</h3>
        <p className="mt-1">Every value below can be changed in the Assumptions panel. Values not tied to a source above are labeled as planning assumptions.</p>
        <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          <li>Electricity ${A.electricityPrice}/kWh, rising {A.electricityEscalation * 100}%/yr</li>
          <li>Cooling use {A.baseCoolingKWh.toLocaleString()} kWh/yr, max cut {A.maxCoolingReduction * 100}%</li>
          <li>Heating {A.baseHeatingKWh.toLocaleString()} kWh-equiv/yr, max increase {A.maxHeatingPenalty * 100}%</li>
          <li>Discount rate {A.discountRate * 100}%, cost inflation {A.costInflation * 100}%</li>
          <li>Planting a 15 gal tree ${A.installCostPerTree}, maintenance ${A.maintenancePerTreeYear}/tree/yr × species factor</li>
          <li>Rainfall {(A.annualRainfallMM / 25.4).toFixed(0)} in/yr, CO₂ {(A.co2PerM2CanopyKg * 0.204816).toFixed(2)} lb per ft² of canopy a year</li>
        </ul>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Sources</h3>
        <ul className="mt-2 space-y-2">
          {SOURCES.map(s => (
            <li key={s.url}><a className="font-medium text-emerald-800 underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a><div className="text-stone-600">{s.used}</div></li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-stone-500">Species figures with a source: {SPECIES.filter(s => s.verified.length).map(s => s.name).join(', ')}. All other species figures are planning assumptions and are marked in the Compare tab.</p>
      </section>
      <section>
        <h3 className="text-base font-semibold text-stone-900">Known limitations</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>The savings are calculated from shade measured at ground level on the building footprint, because that is what the model was calibrated with. The "sun blocked on roof" figure on the map is measured at roof height, where a shadow is shorter, so it can be lower. Wall and window shading, insulation, and AC efficiency are not modeled one by one.</li>
          <li>Building outlines come from OpenStreetMap, which volunteers map and which may be missing or out of date. When none is found, a dashed placeholder appears. Drag its corners to fit your house.</li>
          <li>Property-value effects are excluded because we have not checked evidence that applies here.</li>
          <li>The 3D view is for orientation. Roof shapes are guessed from the aerial photo, neighboring houses are simplified, and the lot outline is an estimate from nearby buildings and roads, not the legal boundary. Existing trees are detected from the photo and shown for context only: they are not in the shade or finance numbers.</li>
          <li>The grain on roads, lawns, roofs and bark comes from photo scans of other places, not from this property: asphalt, roof slates and bark by <a className="text-emerald-800 underline" href="https://polyhaven.com" target="_blank" rel="noreferrer">Poly Haven</a> and grass by <a className="text-emerald-800 underline" href="https://ambientcg.com" target="_blank" rel="noreferrer">ambientCG</a>, all free to use (CC0).</li>
          <li>Tree prices, planting, upkeep and electricity follow the state in your address. Cooling and heating use, rainfall and the species list are for Texas and do not change with the address or the size of the house, so set your own in the Assumptions panel.</li>
          <li>Tree survival, storms, pests (such as oak wilt) and the effect of neighboring trees and buildings are not modeled.</li>
          <li>All results are modeled estimates, not measured results. A certified arborist should confirm species and placement, and you should call 811 before digging.</li>
        </ul>
      </section>
    </div>
  )
}
