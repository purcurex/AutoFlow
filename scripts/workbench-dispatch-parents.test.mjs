import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveDispatchParents} from './workbench-dispatch-parents.mjs'
const scope={companyId:'100000',orgNumber:'hyperzone'},db={query:async()=>[]}
const relation=(number)=>({report:{success:true},raw:JSON.stringify({data:{successCount:1,failureCount:0,totalCount:1,details:[{billNo:number,success:true,data:{billId:'10',billNo:number,entity:'hzkj_orders',billType:'platformOrder',level:'BILL',complete:true}}]}})})
const detail=(billno='TO1',org_id='100000')=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{rows:[{id:'10',billno,org_id,org_number:'hyperzone'}],pageNo:1,pageSize:100,totalCount:1,lastPage:true}})})
const normalize=(raw,root)=>{assert.equal(raw.billNo,root.number);return{complete:raw.complete}}
test('looks up missing parents using exact relation identity then company-checked IDs',async()=>{
 const calls=[];const result=await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'}],db,batchId:'b',scope,normalize,query:async p=>{calls.push(p);return p.operation==='bill-relations'?relation('TO1'):detail()}})
 assert.equal(result.rows[0].billno,'TO1');assert.deepEqual(calls[1].ids,['10']);assert.equal(result.unresolved.length,0)
})
test('wrong parent number or company never becomes a local parent',async()=>{
 for(const response of [detail('OTHER'),detail('TO1','999')]){
 const result=await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'}],db,batchId:'b',scope,normalize,query:async p=>p.operation==='bill-relations'?relation('TO1'):response})
 assert.deepEqual(result.rows,[]);assert.equal(result.unresolved.length,1)
 }
})
test('known parents need no API call and extra unknown parents remain deferred',async()=>{
 const known=await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'}],db:{query:async()=>[{order_number:'TO1'}]},batchId:'b',scope,normalize,query:async()=>assert.fail('known')});assert.deepEqual(known.rows,[])
 const result=await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'},{hzkj_order_no:'TO2'}],db,batchId:'b',scope,normalize,limit:1,query:async p=>p.operation==='bill-relations'?relation('TO1'):detail()})
 assert.deepEqual(result.unresolved,[{number:'TO2',reason:'parent_budget_deferred'}])
})
test('source authentication failure stops parent lookups',async()=>{
 await assert.rejects(resolveDispatchParents({rows:[{hzkj_order_no:'TO1'}],db,batchId:'b',scope,normalize,query:async()=>{throw Error('timestamp_source_unauthorized')}}),/unauthorized/)
})
test('untried parents are processed before repeatedly unresolved ones',async()=>{
 const seen=[];await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'},{hzkj_order_no:'TO2'}],db,batchId:'b',scope,normalize,limit:1,checkedAt:{TO1:'2026-12-05T10:00:00Z'},query:async p=>{seen.push(p);return{report:{success:false,errorCategory:'business-error'}}}})
 assert.deepEqual(seen[0].billNos,['TO2'])
})

test('missing dispatch parents share one request, failed items are never inferred',async()=>{
 const calls=[],data=JSON.parse(relation('TO1').raw).data
 data.details.unshift({billNo:'TO2',success:false});data.totalCount++;data.failureCount++
 const result=await resolveDispatchParents({rows:[{hzkj_order_no:'TO1'},{hzkj_order_no:'TO2'}],db,batchId:'b',scope,normalize,query:async p=>{
  calls.push(p);return p.operation==='bill-relations'?{report:{success:true},data}:detail()
 }})
 assert.deepEqual(calls[0].billNos,['TO1','TO2'])
 assert.deepEqual(calls[1].ids,['10'])
 assert.equal(result.rows.length,1)
 assert.deepEqual(result.unresolved,[{number:'TO2',reason:'relation_item_failed'}])
})
