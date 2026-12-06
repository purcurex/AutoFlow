import test from 'node:test'
import assert from 'node:assert/strict'
import {repairPlan,compareRepair,sourceTime} from './workbench-dispatch-repair.mjs'
const order=(id,number)=>({id,number,kind:'fulfillment',paid_month:'2026-11',receipt:'1'})
const dispatch=(id,parent,patch={})=>({id,parent,kind:'dispatch',amount:'0',freight_month:null,...patch})
test('targets missing directory IDs and unsettled linked shipments, not every historic detail',()=>{
 const p=repairPlan([order('1','TO1'),order('2','TO2'),order('3','TO3'),dispatch('11','TO1'),dispatch('12','TO3',{amount:'12',freight_month:'2026-12'}),dispatch('15','OLD')],['11','12','13','15'],'2026-11')
 assert.deepEqual(p.ids,['11','13']);assert.equal(p.newDispatches,1);assert.equal(p.unsettled[0].number,'TO1');assert.equal(p.missing[0].number,'TO2')
})
test('directory absence is reported without deletion or invented linkage',()=>{
 const p=repairPlan([order('1','TO1'),dispatch('11','TO1')],[],'2026-11');assert.deepEqual(p.ids,[]);assert.deepEqual(p.absent,['11']);assert.equal(p.unsettled.length,1)
})
test('identifies settlement changes whose source timestamp did not advance',()=>{
 assert.deepEqual(compareRepair({modifytime:'2026-11-01 10:00:00',hzkj_actual_freight:'0'},{modifytime:'2026-11-01T02:00:00Z',hzkj_actual_freight:'10'}),{changed:['hzkj_actual_freight'],modifiedTimeAdvanced:false})
 assert.equal(sourceTime('2026-11-01 10:00:00'),'2026-11-01T10:00:00+08:00')
})
test('equivalent source times and numeric formatting are not business changes',()=>{
 const r=compareRepair({hzkj_actual_freight_time:'2026-11-01T02:00:00Z',hzkj_actual_freight:'12.00'},{hzkj_actual_freight_time:'2026-11-01 10:00:00',hzkj_actual_freight:12})
 assert.deepEqual(r.changed,[])
})
test('zero and missing fields stay unresolved, other-month receipts are excluded',()=>{
 const p=repairPlan([{...order('1','TO1'),paid_month:'2026-10'},order('2','TO2'),dispatch('11','TO2',{amount:null})],['11'],'2026-11');assert.deepEqual(p.unsettled.map(x=>x.id),['2']);assert.equal(p.missing.length,0)
})

import {stageDispatchRepair} from './workbench-dispatch-repair.mjs'
test('targeted repair preserves the incremental watermark and skips older source versions',async()=>{
 let saved
 const session={checkpoint:async()=>'2026-12-05T10:00:00Z',start:async()=> 'r',stage:async()=>{},commit:async(...args)=>{saved=args;return{updated:1}},fail:async()=>assert.fail('unexpected failure')}
 await stageDispatchRepair(session,[{id:'1'}])
 assert.equal(saved[1],'2026-12-05T10:00:00Z');assert.equal(saved[3],false);assert.equal(saved[4].selectionTime,'created');assert.equal(saved[4].complete,false)
})
import {validateDispatchRepairFields} from './workbench-dispatch-repair.mjs'
test('missing fields are rejected but explicit source nulls are preserved',()=>{
 const raw={hzkj_order_no:'TO1',hzkj_actual_freight:null,hzkj_actual_freight_time:null,hzkj_textfield1:null,billstatus:'C'}
 assert.deepEqual(validateDispatchRepairFields([raw]),[raw]);delete raw.hzkj_actual_freight_time
 assert.throws(()=>validateDispatchRepairFields([raw]),/missing_hzkj_actual_freight_time/)
})
