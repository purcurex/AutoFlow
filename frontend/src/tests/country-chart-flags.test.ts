// @vitest-environment node
import { expect, it } from 'vitest'
import { init, use } from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GridComponent, LegendComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { applyChartTheme } from '@/utils/chartTheme'
import { countryChartFlag } from '@/utils/country-chart-flags'
import palettes from '@/theme/palettes.json'

use([BarChart, GridComponent, LegendComponent, SVGRenderer])
const source = () => ({ animation: false, legend: {}, grid: { left: 75, right: 24 }, xAxis: { type: 'category', data: ['7月', '8月'] }, yAxis: { type: 'value' }, series: ['US', 'DE', '__others'].map(id => ({ id, name: id, type: 'bar', data: [12, -6] })) })

it('renders complete repeated flag tiles and clickable flag legends without changing values', () => {
  const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 400 })
  try {
    chart.setOption(applyChartTheme(source(), false, 'purple', false, true, 800))
    const svg = chart.renderToSVGString()
    expect(svg).toContain('<pattern')
    expect(svg).toContain(`href="${countryChartFlag('US')}"`)
    expect(svg).toContain('width="14" height="10.5"')
    expect(svg).toContain('width="20" height="15"')
    chart.dispatchAction({ type: 'legendToggleSelect', name: 'US' })
    expect((chart.getOption().legend as any[])[0].selected.US).toBe(false)
    chart.dispatchAction({ type: 'legendToggleSelect', name: 'US' })
    expect((chart.getOption().legend as any[])[0].selected.US).toBe(true)
    expect((chart.getOption().series as any[])[0].data).toEqual([12, -6])
  } finally { chart.dispose() }
})

it('keeps full flag colors in every theme, fits narrow bars and keeps other charts unchanged', () => {
  for (const palette of Object.keys(palettes) as (keyof typeof palettes)[]) for (const dark of [false, true]) {
    const option = applyChartTheme(source(), dark, palette, false, true, 120) as any
    expect(option.series[0].barWidth).toBeLessThan(14)
    expect(option.series[0].itemStyle.color).toEqual({ image: countryChartFlag('US'), imageWidth: option.series[0].barWidth, imageHeight: option.series[0].barWidth * .75, repeat: 'repeat-y' })
    expect(option.legend.data[0]).toMatchObject({ name: 'US', icon: `image://${countryChartFlag('US')}` })
    expect(option.legend.data[2]).toMatchObject({ name: '__others', icon: 'roundRect' })
    expect(typeof option.series[2].itemStyle.color).toBe('string')
    const reverse = source(); reverse.series.reverse()
    expect((applyChartTheme(reverse, dark, palette, false, true, 120) as any).series[2].itemStyle.color).toEqual(option.series[0].itemStyle.color)
  }
  expect((applyChartTheme(source(), false, 'purple') as any).series[0]).not.toHaveProperty('itemStyle')
  expect(countryChartFlag('us')).toBe(countryChartFlag('USA'))
  expect(countryChartFlag('__others')).toBeUndefined()
})
