import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getStockOrders } from '@/api/fop-stock'
import { getFopOrders } from '@/api/fop-orders'
import { getRmaOrders } from '@/api/rma-orders'
import { getReceiptNotices } from '@/api/receipt-notices'
import { getPurchaseGroups } from '@/api/procurement-groups'
import { getPurchaseReturns } from '@/api/purchase-returns'
import { invalidateSession } from '@/utils/session'
import { setMobileQueryMode } from '@/mobile/query-mode'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/api/index', () => ({ default: { get } }))
let version: string, revision: string, permission: string, calls: number
let read: () => Promise<unknown>
const query = { page: 1, pageSize: 20 }
const page = (total = 1) => ({ source: 'fop', items: [], total, ...query,
  replica: { readMode: 'local', revision, datasetId: 'local' } })
beforeEach(() => {
  setMobileQueryMode(false); invalidateSession(); vi.useRealTimers()
  version = 'v1'; revision = 'r1'; permission = 'p1'; calls = 0
  read = async () => page()
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/workbench/replica/local-version') return { available: true, version, revision, authorizationVersion: permission, pollAfterMs: 5000 }
    calls++; return read()
  })
})
afterEach(() => { setMobileQueryMode(false); vi.useRealTimers() })

const listCases = [
  ['履约清单', () => getFopOrders({ ...query, queue: 'unpaid' })],
  ['备货清单', () => getStockOrders(query)],
  ['售后清单', () => getRmaOrders({ ...query, flowStatus: 'all' })],
  ['待入库清单', () => getReceiptNotices(query)],
  ['采购清单', () => getPurchaseGroups({ ...query, queue: 'procurement' })],
  ['采购退货清单', () => getPurchaseReturns({ ...query, workbenchRole: 'procurement' })],
] as const
it.each(listCases.flatMap(([name,load]) => [
  { name, load, mobile:false }, { name, load, mobile:true },
]))('$name reuses cached pages and applies published deltas (mobile=$mobile)', async ({ load, mobile }) => {
  setMobileQueryMode(mobile)
  read = async () => ({...page(0),listToken:'baseline'})
  const first = await load(); first.total = 99
  expect((await load()).total).toBe(0)
  expect(calls).toBe(1)
  version='v2';revision='r2'
  read=async()=>({...page(0),items:undefined,listToken:'next',listDelta:{baseToken:'baseline',collections:{items:{order:[],upserts:[]}}}})
  expect((await load()).items).toEqual([])
  const last=get.mock.calls.filter(([url])=>url!=='/workbench/replica/local-version').at(-1)
  expect(last?.[1].headers).toEqual({'X-Workbench-Delta':'1','X-Workbench-Base':'baseline'})
  expect(calls).toBe(2)
})

it('isolates filters, pagination, mobile scope and account sessions', async () => {
  await getStockOrders(query)
  await getStockOrders({ ...query, warehouseCode: 'HZ' })
  await getStockOrders({ ...query, page: 2 })
  await getStockOrders(query)
  expect(calls).toBe(3)
  setMobileQueryMode(true); await getStockOrders(query)
  invalidateSession(); await getStockOrders(query)
  expect(calls).toBe(5)
})

it('revalidates access but retains unchanged published data across long synchronization cycles', async () => {
  await getStockOrders(query)
  read = async () => page(2)
  expect((await getStockOrders({ ...query, refresh: true })).total).toBe(2)
  expect((await getStockOrders(query)).total).toBe(2)
  expect(calls).toBe(2)
  version = 'v2'; revision = 'r2'; read = async () => page(3)
  expect((await getStockOrders(query)).total).toBe(3)
  permission = 'p2'; version = 'v3'; read = async () => page(4)
  expect((await getStockOrders(query)).total).toBe(4)
  vi.useFakeTimers(); vi.setSystemTime(Date.now() + 6 * 60 * 60_000)
  await getStockOrders(query)
  expect(calls).toBe(4)
  vi.useRealTimers()
})

it('does not reuse rows when local authorization fails', async () => {
  await getStockOrders(query)
  get.mockRejectedValue({ statusCode: 403, code: 'business_scope_changed' })
  await expect(getStockOrders(query)).rejects.toMatchObject({ statusCode: 403 })
  expect(calls).toBe(1)
})

it('keeps a page baseline across publications and merges only changed rows, deletions and page order', async () => {
  read = async () => ({ ...page(3), listToken: 'base-1', items: [{id:'a',value:1},{id:'b',value:1},{id:'c',value:1}] })
  await getStockOrders(query)
  version='v2';revision='r2'
  read = async () => ({...page(3), items:undefined, listToken:'base-2', listDelta:{baseToken:'base-1',collections:{items:{order:['c','b','d'],upserts:[{id:'b',value:2},{id:'d',value:1}]}}}})
  const result=await getStockOrders(query)
  expect(result.items).toEqual([{id:'c',value:1},{id:'b',value:2},{id:'d',value:1}])
  expect(get.mock.calls.filter(([url])=>url.endsWith('/stock-orders')).at(-1)?.[1].headers['X-Workbench-Base']).toBe('base-1')
  expect(await getStockOrders(query)).toEqual(result)
  expect(calls).toBe(2)
})

it('does not discard a baseline after transient failure, and never sends it after permission changes', async () => {
  read=async()=>({...page(),listToken:'base-1'})
  await getStockOrders(query)
  version='v2';revision='r2';read=async()=>{throw new Error('Network')}
  await expect(getStockOrders(query)).rejects.toThrow('Network')
  read=async()=>({...page(),listToken:'base-2'})
  await getStockOrders(query)
  expect(get.mock.calls.filter(([url])=>url.endsWith('/stock-orders')).at(-1)?.[1].headers['X-Workbench-Base']).toBe('base-1')
  permission='p2';version='v3';await getStockOrders(query)
  expect(get.mock.calls.filter(([url])=>url.endsWith('/stock-orders')).at(-1)?.[1].headers['X-Workbench-Base']).toBeUndefined()
})

it('recovers one full current page when a delta baseline cannot be applied',async()=>{
 read=async()=>({...page(),listToken:'base-1',items:[{id:'a'}]})
 await getStockOrders(query);version='v2';revision='r2'
 let attempted=0
 read=async()=>++attempted===1?({...page(),listToken:'base-2',listDelta:{baseToken:'other-tab',collections:{items:{order:['b'],upserts:[{id:'b'}]}}}}):({...page(),listToken:'base-3',items:[{id:'b'}]})
 expect((await getStockOrders(query)).items).toEqual([{id:'b'}])
 expect(calls).toBe(3)
 const last=get.mock.calls.filter(([url])=>url.endsWith('/stock-orders')).at(-1)
 expect(last?.[1].headers['X-Workbench-Base']).toBeUndefined()
 expect((await getStockOrders(query)).items).toEqual([{id:'b'}]);expect(calls).toBe(3)
})

it('shares an in-flight read without a departed page cancelling another consumer', async () => {
  let resolve!: (value: unknown) => void
  read = () => new Promise(done => { resolve = done })
  const controller = new AbortController()
  const first = getStockOrders(query, controller.signal).catch(e => e)
  const second = getStockOrders(query)
  await vi.waitFor(() => expect(calls).toBeGreaterThan(0))
  controller.abort(); resolve(page(7))
  expect((await first).name).toBe('AbortError')
  expect((await second).total).toBe(7)
  expect(calls).toBe(1)
})

it('does not let a slow old read overwrite a newer manual refresh', async () => {
  let resolve!: (value: unknown) => void
  read = () => new Promise(done => { resolve = done })
  const first = getStockOrders(query)
  await vi.waitFor(() => expect(calls).toBe(1))
  read = async () => page(8)
  await getStockOrders({ ...query, refresh: true })
  resolve(page(1)); await first
  expect((await getStockOrders(query)).total).toBe(8)
  expect(calls).toBe(2)
})

it('rejects a read if its session or permission changed while loading', async () => {
  let resolve!: (value: unknown) => void
  read = () => new Promise(done => { resolve = done })
  const first = getStockOrders(query)
  await vi.waitFor(() => expect(calls).toBe(1))
  permission = 'p2'; version = 'v2'; resolve(page())
  await expect(first).rejects.toMatchObject({ statusCode: 403 })
  const second = getStockOrders(query)
  await vi.waitFor(() => expect(calls).toBe(2))
  invalidateSession(); resolve(page())
  await expect(second).rejects.toThrow('Session changed')
})

it('does not cache incomplete datasets or failed reads', async () => {
  read = async () => ({ ...page(0), dataAvailability: { missingDatasets: ['stock'] } })
  await getStockOrders(query); await getStockOrders(query)
  expect(calls).toBe(2)
  read = async () => { throw { statusCode: 503 } }
  await expect(getStockOrders(query)).rejects.toMatchObject({ statusCode: 503 })
  read = async () => page(4)
  expect((await getStockOrders(query)).total).toBe(4)
  expect(calls).toBe(4)
})

it('keeps the published result during sync and reads new rows only after publication', async () => {
  await getStockOrders(query)
  read = async () => page(9)
  expect((await getStockOrders(query)).total).toBe(1)
  expect(calls).toBe(1)
  version = 'published-v2'; revision = 'published-r2'
  expect((await getStockOrders(query)).total).toBe(9)
  expect(calls).toBe(2)
})

it('bounds cached pages and evicts the least recently used query', async () => {
  for (let page = 1; page <= 24; page++) await getStockOrders({ ...query, page })
  await getStockOrders(query)
  await getStockOrders({ ...query, page: 25 })
  await getStockOrders(query)
  expect(calls).toBe(25)
  await getStockOrders({ ...query, page: 2 })
  expect(calls).toBe(26)
})

it('retains unrelated cached lists when only another resource is published',async()=>{
 let stock='stock-1'
 get.mockImplementation(async(url:string)=>{
  if(url==='/workbench/replica/local-version')return {available:true,version,revision,authorizationVersion:permission,dataVersions:{stock,freight:version},pollAfterMs:5000}
  calls++;return page()
 })
 await getStockOrders(query)
 version='v2';revision='r2'
 await getStockOrders(query)
 expect(calls).toBe(1)
 stock='stock-2';await getStockOrders(query);expect(calls).toBe(2)
})

it('keeps cached data after a failed forced refresh for later same-version reads',async()=>{
 await getStockOrders(query)
 read=async()=>{throw {statusCode:503}}
 await expect(getStockOrders({...query,refresh:true})).rejects.toMatchObject({statusCode:503})
 expect((await getStockOrders(query)).total).toBe(1)
 expect(calls).toBe(2)
})

it('reuses both 100-row pages after leaving for dashboard, while explicit refresh reads again',async()=>{
 const first={page:1,pageSize:100},second={page:2,pageSize:100}
 await getStockOrders(first);await getStockOrders(second)
 expect(calls).toBe(2)
 await getStockOrders(second);await getStockOrders(first)
 expect(calls).toBe(2)
 await getStockOrders({...first,refresh:true});expect(calls).toBe(3)
})
