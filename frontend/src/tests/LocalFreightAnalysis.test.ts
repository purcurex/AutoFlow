import { mount, flushPromises as flushVuePromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import EChartStub from '@/components/charts/EChart.vue'
import LocalFreightAnalysis from '@/components/freight/LocalFreightAnalysis.vue'
import FreightDetailsDialog from '@/components/freight/FreightDetailsDialog.vue'
import { getLocalFreight, peekLocalFreight } from '@/api/local-freight'
vi.mock('@/api/local-freight',()=>({getLocalFreight:vi.fn(),peekLocalFreight:vi.fn()}))
vi.mock('@/components/freight/FreightDetailsDialog.vue',()=>({default:{props:['query','name'],template:'<div />'}}))
vi.mock('@/composables/useAnalyticsRefresh',()=>({useAnalyticsRefresh:()=>({updated:vi.fn(),failed:vi.fn()})}))
vi.mock('@/components/charts/EChart.vue',()=>({default:{props:['option','label'],template:'<div class="chart-stub" />'}}))
const measure={billCount:2,previousBillCount:1,amount:'12.34',previousAmount:'10',delta:'2.34',percent:23.4}
const sample={source:'local',currency:'CNY',asOf:'2026-11-17T01:00:00Z',periods:[{id:'p',label:'11-09',from:'2026-11-09',to:'2026-11-15',partial:false}],values:[measure],totals:measure,billCount:2,averagePerBill:'6.17',weightKg:'1',weightBillCount:1,costPerKg:'6.17',series:[{id:'native',label:'实际渠道中文名称',values:[measure],totals:measure,billCount:2}],currencies:['CNY'],warehouses:['HangZhou'],quality:{missingCurrencyCount:1,missingDateCount:0}}
const mountView=()=>mount(LocalFreightAnalysis,{global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}})
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-25T02:00:00Z'));vi.mocked(peekLocalFreight).mockReset();vi.mocked(getLocalFreight).mockReset().mockResolvedValue(sample as any)})
afterEach(()=>vi.useRealTimers())
it('shares freight month ticks while six months stays independent, including negative deltas',async()=>{
 vi.setSystemTime(new Date('2026-11-25T02:00:00Z'))
 const periods=[{id:'current',from:'2026-11-01',to:'2026-11-25'},{id:'previous',from:'2026-10-01',to:'2026-10-31'},{id:'halfYear',from:'2026-06-01',to:'2026-11-25'}]
 vi.mocked(getLocalFreight).mockResolvedValue({...sample,axisReference:{periods,bounds:periods.flatMap(p=>['amount','delta'].map(metric=>({period:p.id,dimension:'carrier',metric,currency:'CNY',min:metric==='delta'?-100:0,max:p.id==='halfYear'?300:p.id==='previous'?100:20})))}} as any)
 const w=mountView();await flushPromises()
 const axis=()=>{const {min,max,interval}=w.findComponent(EChartStub).props('option').yAxis as {min:number;max:number;interval:number};return {min,max,interval}}
 expect(axis()).toEqual({min:0,max:400,interval:100})
 await w.findAll('.month-shortcuts button').find(b=>b.text()==='本月')!.trigger('click');await flushPromises()
 const monthly={...axis()}
 const choose=async(label:string)=>{await w.findAll('.month-shortcuts button').find(b=>b.text()===label)!.trigger('click');await flushPromises()}
 expect(monthly).toEqual({min:0,max:120,interval:20})
 await choose('上月');expect(axis()).toEqual(monthly)
 await choose('近半年');expect(axis()).toEqual({min:0,max:400,interval:100})
 await choose('本月');expect(axis()).toEqual(monthly)
 await w.get('input[type=checkbox]').setValue(true);expect(axis().min).toBeLessThan(-100)
 w.unmount()
})
describe('real local freight chart',()=>{
 it('keeps country/month detail targets while showing tooltip rows in the monthly bar order',async()=>{
  const series=[['US',[10,40]],['DE',[30,20]],['NL',[20,30]],['__others',[100,100]]].map(([id,amounts])=>({...sample.series[0],id,label:id,values:(amounts as number[]).map(amount=>({...measure,amount:String(amount)}))}))
  const periods=[{...sample.periods[0],id:'oct',label:'10月'},{...sample.periods[0],id:'nov',label:'11月'}]
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,canViewDetails:true,periods,series,values:[measure,measure]} as any)
  const w=mountView();await flushPromises();await w.get('[aria-label="运费统计维度"]').setValue('country');await flushPromises()
  const chart=w.findComponent(EChartStub),option=chart.props('option') as any
  expect(option.series.map((s:any)=>s.id)).toEqual(['US','DE','NL','__others'])
  for(const [period,ids] of [[0,['DE','NL','US','__others']],[1,['US','NL','DE','__others']]] as const){
   const tip=option.tooltip.formatter(series.map((s,seriesIndex)=>({seriesName:s.label,seriesIndex,dataIndex:period})))
   const positions=ids.map(id=>tip.indexOf(`>${id}</span>`))
   expect(positions.every(p=>p>=0)).toBe(true);expect(positions).toEqual([...positions].sort((a,b)=>a-b))
  }
  chart.vm.$emit('select',{seriesIndex:1,dataIndex:1});await flushPromises()
  expect(w.findComponent(FreightDetailsDialog).props('query')).toMatchObject({dimension:'country',dimensionId:'DE',periodId:'nov'})
  w.unmount()
 })
 it('drills chart cells into actual source records only when the backend advertises capability',async()=>{
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,canViewDetails:true,canExport:true} as any)
  const w=mountView();await flushPromises()
  w.findComponent(EChartStub).vm.$emit('select',{seriesIndex:0,dataIndex:0});await flushPromises()
  expect(w.findComponent(FreightDetailsDialog).props('query')).toMatchObject({currency:'CNY',dimension:'carrier',dimensionId:'native',periodId:'p'})
  await w.get('[aria-label="运费仓库"]').setValue('HangZhou');await flushPromises()
  expect(w.findComponent(FreightDetailsDialog).exists()).toBe(false);w.unmount()
 })
 it('drills owner department totals through the same local department scope, not the native department dimension',async()=>{
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,canViewDetails:true,series:[{...sample.series[0],id:'p1',departmentId:'d1',departmentName:'业务一部',englishName:'Alex'}],departmentSeries:[{...sample.series[0],id:'d1',label:'业务一部'}]} as any)
  const w=mountView();await flushPromises();await w.get('[aria-label="运费统计维度"]').setValue('owner');await flushPromises()
  w.findComponent(EChartStub).vm.$emit('select',{seriesIndex:0,dataIndex:0});await flushPromises()
  expect(w.findComponent(FreightDetailsDialog).props('query')).toMatchObject({currency:'CNY',dimension:'owner',departmentId:'d1'})
  expect(w.findComponent(FreightDetailsDialog).props('query').dimensionId).toBeUndefined();w.unmount()
 })
 it('groups owner bars by department with English names and retains native-currency comparison deltas',async()=>{
  const owner=(id:string,dept:string,name:string,amount:string)=>({id,label:'中文名',departmentId:dept,englishName:name,values:[measure],totals:{...measure,amount},billCount:2})
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,series:[owner('p2','d2','Bob','20'),owner('p1','d1','Alex','10')],departmentSeries:[{...sample.series[0],id:'d2',label:'业务二部',totals:{...measure,amount:'20'}},{...sample.series[0],id:'d1',label:'业务一部',totals:{...measure,amount:'10'}}]} as any)
  const w=mountView();await flushPromises();await w.get('[aria-label="运费统计维度"]').setValue('owner');await flushPromises()
  const chart=()=>w.findComponent(EChartStub).props('option') as any
  expect(chart().xAxis.data).toEqual(['业务一部','Alex','','业务二部','Bob'])
  expect(chart().series[0].data.map((r:any)=>r?.value??null)).toEqual([10,10,null,20,20])
  expect(chart().series[0].name).toBe('实际运费')
  expect(chart().tooltip.formatter([{dataIndex:1,seriesIndex:0,value:10}])).toContain('订单量：2')
  await w.get('input[type=checkbox]').setValue(true)
  expect(chart().series[0].name).toBe('运费变化')
  expect(chart().series[0].data[0].value).toBe(2.34)
  expect(chart().tooltip.formatter([{dataIndex:1,seriesIndex:0,value:2.34}])).toContain('环比：+23.40%')
  w.unmount()
 })
 it('switches every dimension and time axis with accurate comparison tooltips and table values',async()=>{
  const w=mountView();await flushPromises()
  const bounds={week:['2026-06-01','2026-06-07'],month:['2026-06-01','2026-06-30'],year:['2026-06-01','2026-11-17']}
  for(const grain of ['week','month','year'] as const){
   const [from,to]=bounds[grain]
   vi.mocked(getLocalFreight).mockResolvedValue({...sample,periods:[{id:grain,label:grain,from,to,previousFrom:'2026-05-01',previousTo:'2026-05-31',partial:false}]} as any)
   await w.get('[aria-label="运费时间轴"]').setValue(grain);await w.get('button.query').trigger('click');await flushPromises()
   if(grain==='week')expect(w.get('input[type=date]').attributes('min')).toBe('2026-06-01')
   for(const dim of ['carrier','channel','warehouse','country','customer','owner','department']){
    await w.get('[aria-label="运费统计维度"]').setValue(dim);await flushPromises()
    await w.get('input[type=checkbox]').setValue(true)
    const option=w.findComponent(EChartStub).props('option') as any
    expect(option.xAxis.data).toEqual([grain])
    expect(option.series[0].data).toEqual(dim==='country'?[[0,2.34]]:[2.34])
    const tip=option.tooltip.formatter([{seriesName:'实际渠道中文名称',seriesIndex:0,dataIndex:0,value:2.34}])
    expect(tip).toContain('订单量：2')
    expect(tip).toContain('上期订单量：1')
    expect(tip).toContain('当期');expect(tip).toContain('12.34');expect(tip).toContain('上期');expect(tip).toContain('10.00');expect(tip).toContain('23.40%')
    expect(w.get('tbody').text()).toContain('2.34');expect(w.get('tbody').text()).toContain('23.40%')
    await w.get('input[type=checkbox]').setValue(false)
    expect((w.findComponent(EChartStub).props('option') as any).series[0].data).toEqual(dim==='country'?[[0,12.34]]:[12.34])
    const compact=(w.findComponent(EChartStub).props('option') as any).tooltip.formatter([{seriesName:'万邦物流',seriesIndex:0,dataIndex:0}])
    expect(compact).toContain('display:grid')
    expect(compact).toContain('text-align:right')
    expect(compact).toContain('text-align:left')
    expect(compact).toContain('>2</span>')
    expect(compact).not.toContain('订单量：')
   }
  }
  w.unmount()
 })
 it('does not present unavailable annual comparisons as zero',async()=>{
  const unavailable={amount:'12.34',previousAmount:null,delta:null,percent:null}
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,totals:unavailable,values:[unavailable],series:[{...sample.series[0],totals:unavailable,values:[unavailable]}]} as any)
  const w=mountView();await flushPromises();await w.get('input[type=checkbox]').setValue(true)
  expect((w.findComponent(EChartStub).props('option') as any).series[0].data).toEqual([null])
  expect(w.text()).toContain('上期无可比数据');w.unmount()
 })
 it('shows warehouse names while querying by the original warehouse code',async()=>{
  vi.mocked(getLocalFreight).mockResolvedValue({...sample,warehouses:['01','HNDGLB'],warehouseOptions:[{id:'01',name:'HangZhou'},{id:'HNDGLB',name:'ShenZhen'}]} as any)
  const w=mountView();await flushPromises()
  const select=w.get('[aria-label="运费仓库"]')
  expect(select.text()).toContain('HangZhou');expect(select.text()).toContain('ShenZhen')
  await select.setValue('HNDGLB');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].warehouse).toBe('HNDGLB');w.unmount()
 })
 it('shows native currency, real totals and dimensions without mock labels',async()=>{
  const w=mountView();await flushPromises()
  expect(w.attributes('data-source')).toBe('local')
  expect(w.get('[data-freight-total]').text()).toContain('12.34')
  expect(w.get('[data-freight-total]').text()).not.toContain('$')
  expect(w.text()).toContain('实际渠道中文名称')
  expect(w.text()).toContain('币种缺失 1 单')
  expect(w.text()).not.toContain('Mock')
  w.unmount()
 })
 it('forces manual queries and fetches by native warehouse and dimension',async()=>{
  const w=mountView();await flushPromises();await w.get('select[aria-label="运费仓库"]').setValue('HangZhou');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].warehouse).toBe('HangZhou')
  await w.get('select[aria-label="运费统计维度"]').setValue('channel');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].dimension).toBe('channel')
  await w.get('button.query').trigger('click');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[1]).toEqual({force:true});w.unmount()
 })
 it('clears stale totals when permissions or requests fail',async()=>{
  const w=mountView();await flushPromises();vi.mocked(getLocalFreight).mockRejectedValueOnce({statusCode:403})
  await w.get('button.query').trigger('click');await flushPromises()
  expect(w.find('[data-freight-total]').exists()).toBe(false)
  expect(w.get('[role=alert]').text()).toContain('加载失败');w.unmount()
 })
 it('advances default UTC+8 dates on refresh across week/year boundaries and retains historical selections',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-31T15:59:00Z'))
  const w=mountView();await flushPromises()
  await w.findAll('.month-shortcuts button').find(b=>b.text()==='近半年')!.trigger('click');await flushPromises()
  vi.setSystemTime(new Date('2026-12-31T16:01:00Z'))
  await w.get('button.query').trigger('click');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0]).toMatchObject({year:2027,grain:'month',range:'last6months'})
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].monthOf).toBeUndefined()
  expect(w.get('select[aria-label="运费年份"]').text()).toContain('2027')
  await w.get('[aria-label="运费时间轴"]').setValue('week');await flushPromises()
  await w.get('input[type=date]').setValue('2027-01-01');await flushPromises()
  vi.setSystemTime(new Date('2027-01-04T02:00:00Z'))
  await w.get('button.query').trigger('click');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].weekOf).toBe('2027-01-04')
  await w.get('input[type=date]').setValue('2027-01-02');await flushPromises()
  vi.setSystemTime(new Date('2027-01-11T02:00:00Z'))
  await w.get('button.query').trigger('click');await flushPromises()
  expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].weekOf).toBe('2027-01-02');w.unmount()
 })

})

async function flushPromises(){await flushVuePromises();if(vi.isFakeTimers())await vi.advanceTimersByTimeAsync(200);else await new Promise(resolve=>setTimeout(resolve,205));await flushVuePromises()}

it('keeps totals visible during an uncached filter query and uses a matching cached result immediately',async()=>{
 const w=mountView();await flushPromises()
 let finish!:(value:any)=>void
 vi.mocked(getLocalFreight).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 await w.get('select[aria-label="运费仓库"]').setValue('HangZhou');await flushPromises()
 expect(w.find('[data-freight-total]').exists()).toBe(true)
 finish(sample);await flushPromises()
 vi.mocked(peekLocalFreight).mockReturnValueOnce({...sample,totals:{...measure,amount:'88.88'}} as any)
 vi.mocked(getLocalFreight).mockImplementationOnce(()=>new Promise(()=>{}))
 await w.get('select[aria-label="运费仓库"]').setValue('');await flushPromises()
 expect(w.get('[data-freight-total]').text()).toContain('88.88')
 w.unmount()
})

it.each([
 ['2026-11-25T02:00:00Z','2026-11','2026-10'],
 ['2027-01-05T02:00:00Z','2027-01','2026-12'],
 ['2028-03-05T02:00:00Z','2028-03','2028-02'],
])('queries a single month with cached loading and preserved filters at %s',async(now,current,previous)=>{
 vi.setSystemTime(new Date(now))
 const w=mountView();await flushPromises()
 await w.get('[aria-label="运费仓库"]').setValue('HangZhou');await flushPromises()
 const buttons=w.findAll('.month-shortcuts button')
 const recent=buttons.find(b=>b.text()==='近半年')!,thisMonth=buttons.find(b=>b.text()==='本月')!,lastMonth=buttons.find(b=>b.text()==='上月')!
 expect(recent.attributes('aria-pressed')).toBe('true')
 expect(thisMonth.attributes('aria-pressed')).toBe('false')
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0]).toMatchObject({grain:'month',range:'last6months',year:Number(current.slice(0,4))})
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].monthOf).toBeUndefined()
 await lastMonth.trigger('click');await flushPromises()
 vi.mocked(getLocalFreight).mockClear()
 await thisMonth.trigger('click');await flushPromises()
 expect(getLocalFreight).toHaveBeenCalledTimes(1)
 expect(getLocalFreight).toHaveBeenLastCalledWith(expect.objectContaining({grain:'month',monthOf:current,year:Number(current.slice(0,4)),warehouse:'HangZhou'}),{force:false})
 await thisMonth.trigger('click');await flushPromises()
 expect(getLocalFreight).toHaveBeenCalledTimes(1)
 await lastMonth.trigger('click');await flushPromises()
 expect(getLocalFreight).toHaveBeenLastCalledWith(expect.objectContaining({monthOf:previous,year:Number(previous.slice(0,4))}),{force:false})
 await w.get('[aria-label="运费统计维度"]').setValue('country');await flushPromises()
 expect(getLocalFreight).toHaveBeenLastCalledWith(expect.objectContaining({monthOf:previous,dimension:'country'}),{force:false})
 await recent.trigger('click');await flushPromises()
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0]).toMatchObject({range:'last6months',warehouse:'HangZhou',dimension:'country'})
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].monthOf).toBeUndefined()
 await w.get('[aria-label="运费时间轴"]').setValue('week');await flushPromises()
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].monthOf).toBeUndefined()
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0].range).toBeUndefined()
 w.unmount()
})

it.each([['1.23','$1.23'],['0','$0.00'],[null,''],[undefined,''],['invalid','']])('shows the provided USD average without inventing a missing conversion (%s)',async(amount,expected)=>{
 vi.mocked(getLocalFreight).mockResolvedValue({...sample,averagePerBillUsd:amount} as any)
 const w=mountView();await flushPromises()
 const label=w.find('[data-average-freight-usd]')
 expect(label.exists()).toBe(!!expected)
 if(expected){expect(label.text()).toBe(expected);expect(label.classes()).toContain('metric-detail')}
 w.unmount()
})


it.each([
 ['2026-11-30T16:00:00Z',2026],
 ['2026-12-13T15:59:59Z',2026],
 ['2026-12-13T16:00:00Z',2026],
 ['2026-12-31T16:00:00Z',2027],
 ['2027-01-10T16:00:00Z',2027],
 ['2026-06-02T02:00:00Z',2026],
])('defaults freight to six months independently of the shared monthly rule at %s',async(now,year)=>{
 vi.setSystemTime(new Date(now))
 const w=mountView();await flushPromises()
 expect(vi.mocked(getLocalFreight).mock.calls[0]![0]).toMatchObject({grain:'month',range:'last6months',year})
 expect(vi.mocked(getLocalFreight).mock.calls[0]![0].monthOf).toBeUndefined()
 expect(w.findAll('.month-shortcuts [aria-pressed="true"]').map(b=>b.text())).toEqual(['近半年'])
 w.unmount()
})
it('preserves a manually selected freight month when refreshing past the default week boundary',async()=>{
 vi.setSystemTime(new Date('2026-12-13T02:00:00Z'))
 const w=mountView();await flushPromises()
 await w.findAll('.month-shortcuts button').find(b=>b.text()==='上月')!.trigger('click');await flushPromises()
 vi.setSystemTime(new Date('2026-12-14T02:00:00Z'))
 await w.get('select[aria-label="运费仓库"]').setValue('HangZhou');await flushPromises()
 await w.setProps({revision:1});await flushPromises()
 expect(vi.mocked(getLocalFreight).mock.lastCall?.[0]).toMatchObject({monthOf:'2026-11',year:2026,warehouse:'HangZhou'})
 expect(w.findAll('.month-shortcuts [aria-pressed="true"]').map(b=>b.text())).toEqual(['上月'])
 w.unmount()
})

it('does not repeat current freight amounts in comparison tooltips',async()=>{
 const w=mountView();await flushPromises();await w.get('input[type=checkbox]').setValue(true)
 const chart=w.findComponent(EChartStub).props('option') as any
 const tip=chart.tooltip.formatter([{seriesName:'实际渠道中文名称',seriesIndex:0,dataIndex:0,value:2.34}])
 expect(tip.match(/12\.34/g)).toHaveLength(1)
 expect(tip.indexOf('当期')).toBeLessThan(tip.indexOf('上期'))
 w.unmount()
})

it('keeps freight department colors stable across dimension, comparison and subset changes',async()=>{
 const departments=['业务四部','业务二部'].map((label,i)=>({...sample.series[0],id:`d${i}`,label}))
 vi.mocked(getLocalFreight).mockResolvedValue({...sample,series:departments} as any)
 const w=mountView();await flushPromises()
 await w.get('[aria-label="运费统计维度"]').setValue('department');await flushPromises()
 const chart=()=>w.findComponent(EChartStub).props('option') as any
 expect(chart().series.map((s:any)=>s.itemStyle.color)).toEqual(['#df4f9b','#8b6ce0'])
 expect(chart().series.map((s:any)=>s.data)).toEqual([[12.34],[12.34]])
 await w.get('input[type=checkbox]').setValue(true)
 expect(chart().series.map((s:any)=>s.itemStyle.color)).toEqual(['#df4f9b','#8b6ce0'])
 expect(chart().series.map((s:any)=>s.data)).toEqual([[2.34],[2.34]])
 vi.mocked(getLocalFreight).mockResolvedValue({...sample,series:[departments[1]]} as any)
 await w.get('[aria-label="运费统计维度"]').setValue('carrier');await flushPromises()
 await w.get('[aria-label="运费统计维度"]').setValue('department');await flushPromises()
 expect(chart().series[0].itemStyle.color).toBe('#8b6ce0')
 w.unmount()
})
