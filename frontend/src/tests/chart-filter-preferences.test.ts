import { mount, flushPromises } from '@vue/test-utils'
import { shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invalidateSession } from '@/utils/session'
import { setMobileQueryMode } from '@/mobile/query-mode'
import LocalDashboardAnalytics from '@/components/charts/LocalDashboardAnalytics.vue'
import LocalFreightAnalysis from '@/components/freight/LocalFreightAnalysis.vue'

const mocks=vi.hoisted(()=>({analytics:vi.fn(),freight:vi.fn(),access:undefined as any}))
vi.mock('@/api/local-dashboard-analytics',()=>({getLocalDashboardAnalytics:mocks.analytics,getLocalDashboardTrend:vi.fn()}))
vi.mock('@/api/local-freight',()=>({getLocalFreight:mocks.freight,peekLocalFreight:()=>undefined}))
vi.mock('@/composables/useWorkbenchAccess',()=>({useWorkbenchAccess:()=>({access:mocks.access})}))
vi.mock('@/components/charts/EChart.vue',()=>({default:{name:'EChart',props:['option'],template:'<div data-chart />'}}))
const response={source:'local',asOf:'2026-12-06T00:00:00Z',summaryOnly:false,rows:[],orderCount:0,departments:[{id:'center',name:'营销中心'},{id:'d1',name:'业务一部'},{id:'d2',name:'业务二部'}],defaultDepartmentId:'center',warehouses:[{id:'HZ',name:'杭州仓'}],currencies:[],missingPaidAtCount:0}
const wrappers:ReturnType<typeof mount>[]=[]
const chart=(chartId='order_volume',workbench=false)=>{const w=mount(LocalDashboardAnalytics,{props:{chartId:chartId as any,title:'统计',workbench}});wrappers.push(w);return w}
const freight=()=>{const w=mount(LocalFreightAnalysis,{global:{plugins:[createI18n({legacy:false,locale:'zh-CN',messages:{}})]}});wrappers.push(w);return w}
function login(id:string){localStorage.setItem('user',JSON.stringify({id}))}
async function logout(){invalidateSession();localStorage.removeItem('user');await flushPromises();for(const w of wrappers.splice(0))w.unmount()}
beforeEach(()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-06T02:00:00Z'));localStorage.clear();login('user-a')
 mocks.access=shallowRef({isAdmin:true,businessRole:'admin'})
 mocks.analytics.mockReset().mockImplementation(async()=>response)
 mocks.freight.mockReset().mockRejectedValue(new Error('offline'))
})
afterEach(()=>{for(const w of wrappers.splice(0))w.unmount();setMobileQueryMode(false);invalidateSession();localStorage.clear();vi.useRealTimers();vi.restoreAllMocks()})

describe('account chart filter preferences',()=>{
 it.each(['registrations','department_receipts','salesperson_receipts','order_volume','customer_orders'])('restores %s before its first query after logout',async id=>{
  const w=chart(id);await flushPromises()
  if(id==='department_receipts'){
   expect(w.find('[aria-label="业务部门"]').exists()).toBe(false)
   expect(w.find('[aria-label="仓库"]').exists()).toBe(false)
   await w.get('[aria-label="展示维度"]').setValue('month');await flushPromises()
  }else await w.get('[aria-label="业务部门"]').setValue('d2')
  const dates=w.findAll('input[type=date]');await dates[0]!.setValue('2026-10-03');await dates[1]!.setValue('2026-10-18')
  if(id!=='registrations'&&id!=='department_receipts')await w.get('[aria-label="仓库"]').setValue('HZ')
  if(id==='order_volume'){await w.get('[aria-label="订单类型"]').setValue('stock');await w.findAll('.analysis-controls select')[1]!.setValue('quantity')}
  const dimension=id==='department_receipts'?'month':'person';await w.get('[aria-label="展示维度"]').setValue(dimension)
  await w.get('form').trigger('submit');await flushPromises()
  await logout();login('user-a');mocks.analytics.mockClear()
  const restored=chart(id);await flushPromises()
  expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({chartId:id,from:'2026-10-03',to:'2026-10-18',departmentId:id==='department_receipts'?undefined:'d2',...(['registrations','department_receipts'].includes(id)?{warehouseCode:undefined}:{warehouseCode:'HZ'}),...(id==='order_volume'?{entityType:'stock'}:{})})
  expect((restored.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe(dimension)
  if(id==='order_volume')expect((restored.findAll('.analysis-controls select')[1]!.element as HTMLSelectElement).value).toBe('quantity')
 })
 it('isolates accounts, charts and workbench preferences',async()=>{
  const a=chart();await flushPromises();await a.get('[aria-label="订单类型"]').setValue('stock');await flushPromises();await a.get('[aria-label="业务部门"]').setValue('d2');await flushPromises()
  await logout();login('user-b');mocks.analytics.mockClear();chart();await flushPromises();expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({entityType:'fulfillment'});expect(mocks.analytics.mock.calls[0]![0].departmentId).toBeUndefined()
  await logout();login('user-a');mocks.analytics.mockClear();chart('customer_orders');chart('order_volume',true);await flushPromises();expect(mocks.analytics.mock.calls.every(([q])=>q.entityType==='fulfillment')).toBe(true)
  await logout();login('user-a');mocks.analytics.mockClear();chart();await flushPromises();expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({entityType:'stock',departmentId:'d2'})
 })
 it('keeps calendar shortcuts relative across months and manual dates fixed',async()=>{
  const w=chart();await flushPromises();await w.findAll('.receipt-month-shortcuts button').find(b=>b.text()==='上月')!.trigger('click');await flushPromises();await logout()
  vi.setSystemTime(new Date('2027-01-20T02:00:00Z'));login('user-a');mocks.analytics.mockClear();chart();await flushPromises()
  expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({from:'2026-12-01',to:'2026-12-31'})
 })
 it('does not expand a saved manual monthly-view range on remount',async()=>{
  const w=chart();await flushPromises();await w.get('[aria-label="展示维度"]').setValue('month');await flushPromises()
  await w.findAll('input[type=date]')[0]!.setValue('2026-09-03');await w.findAll('input[type=date]')[1]!.setValue('2026-09-18');await w.get('form').trigger('submit');await flushPromises();await logout();login('user-a');mocks.analytics.mockClear()
  const restored=chart();await flushPromises();expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({from:'2026-09-03',to:'2026-09-18'});expect((restored.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('month')
 })
 it('recovers a revoked saved department once using current server scope',async()=>{
  const w=chart();await flushPromises();await w.get('[aria-label="业务部门"]').setValue('d2');await flushPromises();await logout();login('user-a');mocks.analytics.mockClear()
  mocks.analytics.mockImplementation(async q=>{if(q.departmentId==='d2')throw {response:{status:403}};return {...response,departments:[response.departments[1]],defaultDepartmentId:'d1',summaryOnly:true}})
  const restored=chart();await flushPromises();expect(mocks.analytics.mock.calls.map(([q])=>q.departmentId)).toEqual(['d2',undefined]);expect((restored.get('[aria-label="业务部门"]').element as HTMLSelectElement).value).toBe('d1');expect(restored.find('[role=alert]').exists()).toBe(false)
 })
 it('keeps comparison mode and anchor date',async()=>{
  const w=chart();await flushPromises();await w.get('[aria-label="对比方式"]').setValue('month');await w.get('[aria-label="对比周期日期"]').setValue('2026-10-15');await w.get('form').trigger('submit');await flushPromises();await logout();login('user-a');mocks.analytics.mockClear()
  const restored=chart();await flushPromises();expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({comparison:'month',from:'2026-10-01',to:'2026-10-31'});expect((restored.get('[aria-label="对比周期日期"]').element as HTMLInputElement).value).toBe('2026-10-15')
 })
 it('restores freight dimension, period and comparison even when querying fails',async()=>{
  const w=freight();await flushPromises();await w.get('[aria-label="运费统计维度"]').setValue('country');await w.get('[aria-label="运费时间轴"]').setValue('week');await w.get('input[type=date]').setValue('2026-10-15');await w.get('input[type=checkbox]').setValue(true);await flushPromises()
  await logout();login('user-a');mocks.freight.mockClear();const restored=freight();await flushPromises()
  expect(mocks.freight.mock.calls[0]![0]).toMatchObject({dimension:'country',grain:'week',weekOf:'2026-10-15',year:2026});expect((restored.get('input[type=checkbox]').element as HTMLInputElement).checked).toBe(true)
 })
 it('ignores corrupted settings and tolerates blocked storage',async()=>{
  const w=chart();await flushPromises();await w.get('[aria-label="订单类型"]').setValue('stock');await flushPromises();await logout();login('user-a')
  const key=Object.keys(localStorage).find(k=>k.startsWith('autoflow-chart-preferences:'))!;expect(key).toBeTruthy();localStorage.setItem(key,'{broken')
  const restored=chart();await flushPromises();expect((restored.get('[aria-label="订单类型"]').element as HTMLSelectElement).value).toBe('fulfillment')
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('quota')});await restored.get('[aria-label="展示维度"]').setValue('country');await flushPromises();expect(restored.find('[role=alert]').exists()).toBe(false)
 })
 it('restores navigation and page reload settings without retaining result data',async()=>{
  const w=chart();await flushPromises();await w.get('[aria-label="订单类型"]').setValue('stock');await flushPromises();await w.get('[aria-label="展示维度"]').setValue('country')
  wrappers.splice(wrappers.indexOf(w),1);w.unmount();mocks.analytics.mockClear()
  const restored=chart();await flushPromises()
  expect(mocks.analytics.mock.calls[0]![0].entityType).toBe('stock');expect((restored.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('country')
  const settings=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('autoflow-chart-preferences:'))!)!)
  expect(Object.keys(settings).sort()).toEqual(['filters','version'])
  expect(Object.keys(settings.filters).sort()).toEqual(['comparison','comparisonAnchor','department','dimension','entity','from','metric','receiptShortcut','to','warehouse'])
 })
 it('saves a pending edit on immediate logout before reset handlers clear it',async()=>{
  const w=chart();await flushPromises()
  const input=w.get('[aria-label="展示维度"]').element as HTMLSelectElement;input.value='country';input.dispatchEvent(new Event('change',{bubbles:true}))
  await logout();login('user-a');const restored=chart();await flushPromises();expect((restored.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('country')
 })
 it('rejects invalid saved values and dates while keeping valid selections',async()=>{
  chart();await flushPromises();await logout();login('user-a')
  const key=Object.keys(localStorage).find(k=>k.startsWith('autoflow-chart-preferences:'))!
  localStorage.setItem(key,JSON.stringify({version:1,filters:{from:'2099-01-01',to:'2099-01-30',receiptShortcut:'',entity:'stock',dimension:'removed',comparison:'invalid',metric:'unknown',warehouse:{id:'HZ'},department:['d2'],comparisonAnchor:'2026-02-31',ignored:'secret'}}))
  mocks.analytics.mockClear();const restored=chart();await flushPromises()
  expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({from:'2026-11-01',to:'2026-11-30',entityType:'stock',comparison:undefined,warehouseCode:undefined,departmentId:undefined})
  expect((restored.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('person')
 })
 it('keeps the last complete date range when an unfinished edit is left empty',async()=>{
  const w=chart();await flushPromises();await w.findAll('input[type=date]')[0]!.setValue('2026-10-03');await w.findAll('input[type=date]')[1]!.setValue('2026-10-18');await w.get('form').trigger('submit');await flushPromises()
  await w.findAll('input[type=date]')[0]!.setValue('');await logout();login('user-a');mocks.analytics.mockClear();chart();await flushPromises()
  expect(mocks.analytics.mock.calls[0]![0]).toMatchObject({from:'2026-10-03',to:'2026-10-18'})
 })
 it('keeps mobile and desktop selections separate for the same account',async()=>{
  const desktop=chart();await flushPromises();await desktop.get('[aria-label="展示维度"]').setValue('country');await logout();setMobileQueryMode(true);login('user-a')
  const mobile=chart();await flushPromises();expect((mobile.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('person');await mobile.get('[aria-label="展示维度"]').setValue('warehouse')
  await logout();login('user-a');const restoredMobile=chart();await flushPromises();expect((restoredMobile.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('warehouse')
  await logout();setMobileQueryMode(false);login('user-a');const restoredDesktop=chart();await flushPromises();expect((restoredDesktop.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('country')
 })
 it('does not persist settings without an account or reuse anonymous settings',async()=>{
  localStorage.removeItem('user');const w=chart();await flushPromises();await w.get('[aria-label="展示维度"]').setValue('country');await logout()
  expect(Object.keys(localStorage).some(k=>k.startsWith('autoflow-chart-preferences:'))).toBe(false)
  login('user-a');const signedIn=chart();await flushPromises();expect((signedIn.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('person')
 })
 it('does not let responses or reset defaults from an old session overwrite preferences',async()=>{
  let complete!:(value:typeof response)=>void
  const w=chart();await flushPromises();await w.get('[aria-label="展示维度"]').setValue('country')
  mocks.analytics.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve}));await w.get('[aria-label="业务部门"]').setValue('d2');await flushPromises()
  await logout();login('user-b');complete(response);await flushPromises();const b=chart();await flushPromises();expect((b.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('person')
  await logout();login('user-a');mocks.analytics.mockClear();const a=chart();await flushPromises();expect(mocks.analytics.mock.calls[0]![0].departmentId).toBe('d2');expect((a.get('[aria-label="展示维度"]').element as HTMLSelectElement).value).toBe('country')
 })
 it('does not retry saved filters when authentication expires',async()=>{
  chart();await flushPromises();await logout();login('user-a');mocks.analytics.mockClear();mocks.analytics.mockRejectedValue({response:{status:401}})
  const w=chart();await flushPromises();expect(mocks.analytics).toHaveBeenCalledTimes(1);expect(w.find('[role=alert]').exists()).toBe(true)
 })
 it('moves freight relative month shortcuts across the year while retaining country view',async()=>{
  const w=freight();await flushPromises();await w.get('[aria-label="运费统计维度"]').setValue('country');await w.findAll('button').find(b=>b.text()==='上月')!.trigger('click');await flushPromises();await logout()
  vi.setSystemTime(new Date('2027-02-20T02:00:00Z'));login('user-a');mocks.freight.mockClear();freight();await flushPromises()
  expect(mocks.freight.mock.calls[0]![0]).toMatchObject({year:2027,monthOf:'2027-01',dimension:'country',grain:'month'})
 })
})
