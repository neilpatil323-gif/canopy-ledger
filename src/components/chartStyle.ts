// One look for every results chart. Text sizes are in rem, so they follow the reader's larger-text setting.
export const GRID = '#ececec'
export const INK2 = '#57534e'
export const axisText = { fill: INK2, fontSize: '0.8125rem' }
export const axisProps = { tick: axisText, tickLine: false, axisLine: { stroke: GRID }, minTickGap: 14 }
/** Axis as wide as its longest label: a fixed width would cut the labels at larger text sizes. */
export const yAxisProps = { ...axisProps, minTickGap: 0, width: 'auto' as const }
/** Narrower than any phone chart, so the tooltip can never widen the page. Never takes the pointer from the chart. */
export const tipBox = { maxWidth: 'min(12rem, 60vw)', pointerEvents: 'none' as const, zIndex: 5 }
/** The big figure of a result card. */
export const bigFigure = 'font-display text-2xl font-semibold tabular-nums tracking-tight sm:text-[1.75rem]'
