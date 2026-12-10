import { ListDeltaStore } from './list-delta'

const page=(items:any[],revision='r1',extra={})=>({items,total:items.length,page:1,pageSize:20,replica:{readMode:'local',revision,datasetId:'b'},...extra})
describe('authorized local page deltas',()=>{
 it('sends only added/changed rows and the authoritative new order, including deletions and page backfill',()=>{
  const store=new ListDeltaStore(),a={id:'a',status:'paid'},b={id:'b',status:'pending'},c={id:'c',status:'pending'}
  const first=store.encode('scope',page([a,b,c]))
  const next=store.encode('scope',page([c,{...b,status:'shipped'},{id:'d'}],'r2'),first.listToken)
  expect(next.items).toBeUndefined()
  expect(next.listDelta.collections.items).toEqual({order:['c','b','d'],upserts:[{...b,status:'shipped'},{id:'d'}]})
  expect(next.listDelta.baseToken).toBe(first.listToken)
  expect(next.replica.revision).toBe('r2')
 })
 it('does not retransmit unchanged rows and supports parcel grouping changes independently',()=>{
  const store=new ListDeltaStore(),items=[{id:'a',items:[{id:'line',quantity:2}]}]
  const first=store.encode('scope',page(items,'r1',{parcelGroups:[{id:'p',orderIds:['a']}]}))
  const next=store.encode('scope',page(items,'r2',{parcelGroups:[{id:'p',orderIds:['a','b']}]}),first.listToken)
  expect(next.listDelta.collections.items.upserts).toEqual([])
  expect(next.listDelta.collections.parcelGroups.upserts).toHaveLength(1)
 })
 it('isolates accounts/filters/mode and returns a full page when a baseline expires or is evicted',()=>{
  let now=0;const store=new ListDeltaStore(()=>now,100,2)
  const first=store.encode('account-a/filter-1',page([{id:'a'}]))
  expect(store.encode('account-b/filter-1',page([{id:'b'}]),first.listToken).items).toEqual([{id:'b'}])
  now=101
  expect(store.encode('account-a/filter-1',page([{id:'a'}]),first.listToken).listDelta).toBeUndefined()
  const next=store.encode('x',page([{id:'x'}]))
  store.encode('y',page([]));store.encode('z',page([]))
  expect(store.encode('x',page([]),next.listToken).items).toEqual([])
 })
 it('fails back to full pages for duplicate IDs, unavailable data or another dataset',()=>{
  const store=new ListDeltaStore(),first=store.encode('x',page([{id:'a'}]))
  expect(store.encode('x',page([{id:'a'},{id:'a'}]),first.listToken).listToken).toBeUndefined()
  expect(store.encode('x',page([],'r2',{dataAvailability:{queueAvailable:false}}),first.listToken).listDelta).toBeUndefined()
  expect(store.encode('x',page([{id:'a'}],'r2',{replica:{readMode:'local',datasetId:'other',revision:'r2'}}),first.listToken).items).toEqual([{id:'a'}])
 })
 it('recognizes nested changes and keeps multiple baselines valid for simultaneous tabs',()=>{
  const store=new ListDeltaStore(),first=store.encode('x',page([{id:'a',lines:[{qty:1}]}]))
  store.encode('x',page([{id:'a',lines:[{qty:2}]}],'r2'),first.listToken)
  const third=store.encode('x',page([{id:'a',lines:[{qty:3}]}],'r3'),first.listToken)
  expect(third.listDelta.collections.items.upserts[0].lines[0].qty).toBe(3)
 })
})
