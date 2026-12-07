import { mount,flushPromises } from '@vue/test-utils'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import AnalyticsTrendDialog from '@/components/charts/AnalyticsTrendDialog.vue'
import { invalidateSession } from '@/utils/session'
const get=vi.hoisted(()=>vi.fn())
vi.mock('@/api/local-dashboard-analytics',()=>({getLocalDashboardTrend:get}))
vi.mock('@/components/charts/EChart.vue',()=>({default:{name:'EChart',props:['option','label'],template:'<div data-chart />'}}))
const target={dimension:'person' as const,id:'p1',name:'Alex'}
const props={title:'订单量分析',target,targets:[target,{...target,id:'p2',name:'Betty'}],query:{chartId:'order_volume' as const,from:'2026-11-01',to:'2026-11-03',departmentId:'d1',warehouseCode:'01',entityType:'fulfillment' as const},metric:'orders' as const,metricLabel:'订单数',scope:'业务一部 · HangZhou'}
const sample={source:'local',grain:'day',from:'2026-11-01',to:'2026-11-03',orderCount:3,totalQuantity:'5',amount:null,missingAmountCount:0,points:[{period:'2026-11-01',orderCount:3,quantity:'5',amount:null}]}
beforeEach(()=>{get.mockReset();get.mockResolvedValue(sample);HTMLDialogElement.prototype.showModal=vi.fn(function(this:HTMLDialogElement){this.setAttribute('open','')});HTMLDialogElement.prototype.close=vi.fn()})
afterEach(()=>{document.body.innerHTML='';vi.restoreAllMocks();vi.useRealTimers()})
describe('analytics trend dialog',()=>{
 it('coalesces rapid target changes and never publishes a superseded response',async()=>{
  vi.useFakeTimers()
  const w=mount(AnalyticsTrendDialog,{props,attachTo:document.body});await flushPromises()
  let finish!:(value:unknown)=>void
  get.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
  await w.setProps({target:{...target,id:'p2',name:'Betty'}})
  await w.setProps({target:{...target,id:'p3',name:'Carol'}})
  await w.setProps({target:{...target,id:'p4',name:'Dora'}})
  expect(get).toHaveBeenCalledTimes(2)
  finish({...sample,orderCount:999});await flushPromises()
  expect(document.querySelector('.trend-total strong')?.textContent).not.toBe('999')
  await vi.advanceTimersByTimeAsync(200);await flushPromises()
  expect(get).toHaveBeenCalledTimes(3)
  expect(get.mock.lastCall![0]).toMatchObject({id:'p4'})
  expect(document.querySelector('.trend-total strong')?.textContent).toBe('3')
  await w.setProps({target});w.unmount();await vi.advanceTimersByTimeAsync(250)
  expect(get).toHaveBeenCalledTimes(3)
 })
 it('carries the applied filters and reaggregates the chosen grain',async()=>{
  const w=mount(AnalyticsTrendDialog,{props,attachTo:document.body});await flushPromises()
  expect(get).toHaveBeenLastCalledWith({...props.query,dimension:'person',id:'p1',grain:'day'})
  const monthly=[...document.querySelectorAll('button')].find(b=>b.textContent==='按月')!;monthly.click();await flushPromises()
  expect(get.mock.lastCall![0]).toMatchObject({grain:'month',departmentId:'d1',warehouseCode:'01'})
  expect(document.querySelector('[aria-modal=true]')).not.toBeNull();w.unmount()
 })
 it('clears old data and rejects a delayed response after target changes',async()=>{
  vi.useFakeTimers()
  let finish!:(value:unknown)=>void
  get.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
  const w=mount(AnalyticsTrendDialog,{props,attachTo:document.body});await flushPromises()
  await w.setProps({target:{...target,id:'p2',name:'Betty'}});await flushPromises()
  expect(document.querySelector('.trend-total strong')?.textContent).toBe('3')
  finish({...sample,orderCount:999});await flushPromises()
  expect(document.querySelector('.trend-total strong')?.textContent).toBe('3')
  get.mockRejectedValueOnce({statusCode:403});await w.setProps({target});await vi.advanceTimersByTimeAsync(200);await flushPromises()
  expect(document.querySelector('[data-chart]')).toBeNull()
  expect(document.querySelector('[role=alert]')?.textContent).toContain('趋势暂不可用');w.unmount()
 })
 it('closes and clears data when the session changes; Escape is supported',async()=>{
  const w=mount(AnalyticsTrendDialog,{props,attachTo:document.body});await flushPromises()
  document.querySelector('dialog')!.dispatchEvent(new Event('cancel'));expect(w.emitted('close')).toHaveLength(1)
  invalidateSession();await flushPromises()
  expect(w.emitted('close')).toHaveLength(2);expect(document.querySelector('[data-chart]')).toBeNull();w.unmount()
 })
})

it('offers day/week/month for salesperson receipts and queries the same authorized target and date range',async()=>{
 vi.useFakeTimers()
 get.mockImplementation(async q=>({...sample,...q,points:[]}))
 const w=mount(AnalyticsTrendDialog,{props:{...props,query:{...props.query,chartId:'salesperson_receipts'},metric:'amount'},attachTo:document.body});await flushPromises()
 const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.trend-grain button'))
 expect(buttons.map(b=>b.textContent)).toEqual(['按日','按周','按月'])
 get.mockClear();buttons[1]!.click();await flushPromises();await vi.advanceTimersByTimeAsync(400);await flushPromises()
 expect(get).toHaveBeenCalledTimes(1)
 expect(get.mock.calls[0]![0]).toMatchObject({chartId:'salesperson_receipts',dimension:'person',id:'p1',grain:'week',from:props.query.from,to:props.query.to,departmentId:'d1'})
 expect(buttons[1]!.getAttribute('aria-pressed')).toBe('true');w.unmount()
})

it('offers weekly department trends without changing the department or applied range',async()=>{
 vi.useFakeTimers()
 get.mockImplementation(async q=>({...sample,...q,points:[]}))
 const department={dimension:'department' as const,id:'d1',name:'业务一部'}
 const w=mount(AnalyticsTrendDialog,{props:{...props,target:department,targets:[department],query:{...props.query,chartId:'department_receipts'},metric:'amount'},attachTo:document.body});await flushPromises()
 const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('.trend-grain button'))
 expect(buttons.map(b=>b.textContent)).toEqual(['按日','按周','按月'])
 for(const [index,grain] of [[1,'week'],[2,'month'],[0,'day']] as const){
  buttons[index]!.click();await flushPromises();await vi.advanceTimersByTimeAsync(400);await flushPromises()
  expect(get.mock.lastCall![0]).toMatchObject({chartId:'department_receipts',dimension:'department',id:'d1',grain,from:props.query.from,to:props.query.to})
  expect(buttons[index]!.getAttribute('aria-pressed')).toBe('true')
 }
 w.unmount()
})
