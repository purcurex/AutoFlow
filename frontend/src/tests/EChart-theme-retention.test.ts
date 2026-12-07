import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import EChart from '@/components/charts/EChart.vue'
import palettes from '@/theme/palettes.json'
import { countryChartFlag } from '@/utils/country-chart-flags'
import { useTheme } from '@/composables/useTheme'
const mock = vi.hoisted(() => ({ on: vi.fn(), setOption: vi.fn(), dispose: vi.fn(), init: vi.fn(), getOption: vi.fn(() => ({ legend: [{ selected: { A: false } }], dataZoom: [] })) }))
vi.mock('echarts/core', () => ({ use: vi.fn(), init: mock.init.mockImplementation(() => ({ ...mock, resize: vi.fn() })) }))
vi.mock('@/composables/useChartAccess', () => ({ useChartCapabilities: () => ({ canExport: false }) }))
it('recolors in place without recreating the chart and retains legend selection', async () => {
 vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
 const theme = useTheme(); theme.setTheme(false); theme.setPalette('blue')
 const wrapper = mount(EChart, { props: { label: 'test', legendFocus:false, countryColors: true, option: { legend: {}, series: [{ id: 'US', type: 'bar', data: [12] }] } } })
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

it('focuses the clicked legend series and grays peers without hiding their data',async()=>{
 vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}})
 const wrapper=mount(EChart,{props:{label:'departments',legendFocus:true,option:{legend:{data:['A','B']},series:[{name:'A',type:'bar',itemStyle:{color:'#00b894'},data:[10]},{name:'B',type:'bar',itemStyle:{color:'#ef6c35'},data:[20]}]}}})
 const handler=mock.on.mock.calls.filter(([event])=>event==='legendselectchanged').at(-1)?.[1]
 expect(handler).toBeTypeOf('function')
 handler({name:'A',selected:{A:false,B:true}})
 let option=mock.setOption.mock.calls.at(-1)![0]
 expect(option.series[0].itemStyle.color).toBe('#00b894')
 expect(option.series[1].itemStyle.color).toBe('#94a3b8')
 expect(option.series[1].data).toEqual([20])
 expect(option.legend[0].selected).toEqual({A:true,B:true})
 handler({name:'B'});option=mock.setOption.mock.calls.at(-1)![0]
 expect(option.series[1].itemStyle.color).toBe('#ef6c35')
 handler({name:'B'});option=mock.setOption.mock.calls.at(-1)![0]
 expect(option.series[0].itemStyle.color).toBe('#00b894')
 wrapper.unmount();vi.unstubAllGlobals()
})

it('uses legend focus by default and limits tooltip to the selected series',()=>{
 vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}})
 const wrapper=mount(EChart,{props:{label:'all charts',option:{legend:{data:['A','B']},tooltip:{valueFormatter:(v:number)=>'$'+v.toFixed(2)},series:[{name:'A',type:'line',data:[10]},{name:'B',type:'line',data:[20]}]}}})
 const handler=mock.on.mock.calls.filter(([event])=>event==='legendselectchanged').at(-1)![1]
 handler({name:'B'})
 const option=mock.setOption.mock.calls.at(-1)![0]
 expect(option.series[0].silent).toBe(true)
 expect(option.series[0].label.show).toBe(false)
 expect(option.tooltip.formatter([{seriesName:'A',seriesIndex:0,axisValueLabel:'11月',value:10},{seriesName:'B',seriesIndex:1,axisValueLabel:'11月',value:20}])).toBe('11月\nB：$20.00')
 expect(option.tooltip.formatter({seriesName:'A',seriesIndex:0,value:10})).toBe('')
 handler({name:'B'})
 expect(mock.setOption.mock.calls.at(-1)![0].series[0].silent).not.toBe(true)
 wrapper.unmount();vi.unstubAllGlobals()
})
