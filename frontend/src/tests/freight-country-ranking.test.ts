// @vitest-environment node
import { expect, it } from 'vitest'
import { init, use } from 'echarts/core'
import { CustomChart } from 'echarts/charts'
import { GridComponent, LegendComponent, DataZoomComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import type { FreightSeries } from '@/api/local-freight'
import { freightCountryOrder, freightCountrySeries } from '@/utils/freight-country-ranking'
import { applyChartTheme } from '@/utils/chartTheme'
import { countryChartFlag } from '@/utils/country-chart-flags'
import { mobileChartPage } from '@/mobile/chart-layout'

use([CustomChart, GridComponent, LegendComponent, DataZoomComponent, SVGRenderer])
const row = (id: string, amounts: number[], billCount = 1): FreightSeries => {
  const values = amounts.map(amount => ({ amount: String(amount), billCount, previousAmount: '50', delta: String(amount - 50), percent: null }))
  return { id, label: id, values, totals: values[0]!, billCount }
}
const rows = () => [row('US', [10, 40, 10, 40]), row('DE', [30, 20, 30, 20]), row('NL', [20, 30, 20, 30]), row('__others', [100, 100, 100, 100])]

it('ranks each period by freight, breaks ties by bill count then country, and leaves source rows unchanged', () => {
  const source = rows(), before = JSON.stringify(source)
  expect(freightCountryOrder(source, 0)).toEqual([1, 2, 0, 3])
  expect(freightCountryOrder(source, 1)).toEqual([0, 2, 1, 3])
  expect(JSON.stringify(source)).toBe(before)
  expect(freightCountryOrder([row('US', [10], 1), row('NL', [10], 2), row('DE', [10], 2), row('__others', [1000], 100)], 0)).toEqual([2, 1, 0, 3])
})

it.each([false, true])('renders independent monthly order with full flags, working legend and original detail indexes (comparison=%s)', comparison => {
  const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 1600, height: 450 })
  try {
    const source = { animation: false, legend: {}, grid: { left: 75, right: 24 }, xAxis: { type: 'category', data: ['7月', '8月', '9月', '10月'] }, yAxis: { type: 'value' }, series: freightCountrySeries(rows(), comparison) }
    chart.setOption(applyChartTheme(source, false, 'purple', false, true, 1600))
    const shape = (series: number, period: number) => (chart as any).getModel().getSeriesByIndex(series).getData().getItemGraphicEl(period)?.shape
    const order = (period: number, indices = [0, 1, 2, 3]) => indices.sort((a, b) => shape(a, period).x - shape(b, period).x)
    expect(order(0)).toEqual([1, 2, 0, 3]); expect(order(1)).toEqual([0, 2, 1, 3])
    expect(shape(0, 0).height).toBeGreaterThan(0)
    expect(chart.renderToSVGString()).toContain(`href="${countryChartFlag('NL')}"`)
    expect(chart.renderToSVGString()).toContain('width="14" height="10.5"')
    const before = shape(0, 0).x
    chart.dispatchAction({ type: 'legendToggleSelect', name: 'NL' })
    expect(order(0, [0, 1, 3])).toEqual([1, 0, 3]); expect(shape(0, 0).x).toBeLessThan(before)
    expect((chart.getOption().series as any[])[0].data[1]).toEqual([1, comparison ? -10 : 40])
    chart.dispatchAction({ type: 'legendToggleSelect', name: 'NL' })
    expect(order(0)).toEqual([1, 2, 0, 3])
    // Mobile paging retains original period indexes in renderItem and details.
    chart.setOption(mobileChartPage(applyChartTheme(source, false, 'purple', false, true, 1600), 1).option, true)
    const data = (chart as any).getModel().getSeriesByIndex(0).getData()
    expect(data.getRawIndex(0)).toBe(3)
    expect(data.getItemGraphicEl(0).shape.height).toBeGreaterThan(0)
  } finally { chart.dispose() }
})

it('preserves unavailable comparison values and renders no fabricated zero bar', () => {
  const source = rows(); source[0]!.values[0]!.delta = null
  const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 400 })
  try {
    chart.setOption({ animation: false, grid: {}, xAxis: { type: 'category', data: ['a','b','c','d'] }, yAxis: {}, series: freightCountrySeries(source, true) })
    expect((chart.getOption().series as any[])[0].data[0]).toEqual([0, null])
    expect((chart as any).getModel().getSeriesByIndex(0).getData().getItemGraphicEl(0)).toBeUndefined()
  } finally { chart.dispose() }
})
