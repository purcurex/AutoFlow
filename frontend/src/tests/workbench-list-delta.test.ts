import { expect, it } from 'vitest'
import { applyWorkbenchDelta } from '@/utils/workbench-list-delta'
const base={listToken:'one',replica:{datasetId:'b'},items:[{id:'a',value:1},{id:'b',value:2}],parcelGroups:[{id:'p'}]}
const delta=(collections:unknown)=>({listToken:'two',replica:{datasetId:'b',revision:'r2'},total:2,listDelta:{baseToken:'one',collections}})
it('reuses unchanged row objects, takes authoritative membership and independently patches parcel groups',()=>{
 const result=applyWorkbenchDelta(base,delta({items:{order:['b','c'],upserts:[{id:'c',value:3}]},parcelGroups:{order:[],upserts:[]}})) as any
 expect(result.items).toEqual([{id:'b',value:2},{id:'c',value:3}]);expect(result.items[0]).toBe(base.items[1])
 expect(result.parcelGroups).toEqual([]);expect(result.listDelta).toBeUndefined();expect(base.items).toHaveLength(2)
})
it.each([
 {items:{order:['a','a'],upserts:[]}},
 {items:{order:['missing'],upserts:[]}},
 {items:{order:['a'],upserts:[{id:'b'}]}},
 {items:{order:['a'],upserts:[{id:'a'},{id:'a'}]}},
 {arbitrary:{order:[],upserts:[]}},
])('rejects unusable deltas for full-page recovery: %j',collections=>{
 expect(applyWorkbenchDelta(base,delta(collections))).toBeUndefined()
})
it('never merges a different base or dataset, and removes fields no longer returned',()=>{
 expect(applyWorkbenchDelta({...base,listToken:'old'},delta({items:{order:[],upserts:[]}}))).toBeUndefined()
 expect(applyWorkbenchDelta({...base,replica:{datasetId:'other'}},delta({items:{order:[],upserts:[]}}))).toBeUndefined()
 const next=applyWorkbenchDelta(base,delta({items:{order:[],upserts:[]}})) as any
 expect(next.parcelGroups).toBeUndefined()
})
