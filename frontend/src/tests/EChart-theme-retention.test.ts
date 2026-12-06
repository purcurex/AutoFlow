import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import EChart from '@/components/charts/EChart.vue'
import palettes from '@/theme/palettes.json'
import { countryChartFlag } from '@/utils/country-chart-flags'
import { useTheme } from '@/composables/useTheme'
const mock = vi.hoisted(() => ({ setOption: vi.fn(), dispose: vi.fn(), init: vi.fn(), getOption: vi.fn(() => ({ legend: [{ selected: { A: false } }], dataZoom: [] })) }))
vi.mock('echarts/core', () => ({ use: vi.fn(), init: mock.init.mockImplementation(() => ({ ...mock, on: vi.fn(), resize: vi.fn() })) }))
vi.mock('@/composables/useChartAccess', () => ({ useChartCapabilities: () => ({ canExport: false }) }))
it('recolors in place without recreating the chart and retains legend selection', async () => {
 vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
 const theme = useTheme(); theme.setTheme(false); theme.setPalette('blue')
 const wrapper = mount(EChart, { props: { label: 'test', countryColors: true, option: { legend: {}, series: [{ id: 'US', type: 'bar', data: [12] }] } } })
 theme.setPalette('orange'); await nextTick()
 expect(mock.init).toHaveBeenCalledTimes(1)
 expect(mock.dispose).not.toHaveBeenCalled()
 let [option, flags] = mock.setOption.mock.calls.at(-1)!
 expect(flags.notMerge).toBe(false); expect(option.animation).toBe(false)
 expect(option.series[0].data).toEqual([12]); expect(option.legend[0].selected).toEqual({ A: false })
 for (const palette of ['blue','green','purple','orange'] as const) for (const dark of [false,true]) {
  theme.setPalette(palette); theme.setTheme(dark); await nextTick()
  const recolored=mock.setOption.mock.calls.at(-1)![0]
  expect(recolored.series[0].itemStyle.color).toMatchObject({ image: countryChartFlag('US'), repeat: 'repeat-y' })
  expect(recolored.series[0].lineStyle.color).toBe(palettes[palette].countrySeries[dark?'dark':'light'].navy)
  expect(recolored.legend[0].data[0]).toMatchObject({ name: undefined, icon: `image://${countryChartFlag('US')}` })
  expect(recolored.legend[0].selected).toEqual({ A: false })
 }
 theme.setTheme(false); await nextTick()
 ;[option, flags] = mock.setOption.mock.calls.at(-1)!
 expect(option.darkMode).toBe(false); expect(flags.notMerge).toBe(false)
 expect(mock.init).toHaveBeenCalledTimes(1)
 wrapper.unmount(); vi.unstubAllGlobals()
})
