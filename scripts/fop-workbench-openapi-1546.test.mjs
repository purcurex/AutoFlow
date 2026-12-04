import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildRequest,runQuery} from './fop-workbench-openapi.mjs'
const scope={orgNumber:'hyperzone.test'}
const window={startModifytime:'2026-11-26 00:00:00',endModifytime:'2026-11-27 00:00:00'}
test('1546 fulfillment batch sends the filter-bound ids parameter without losing Long precision',async()=>{
 const ids=['2488445013168528384','9223372036854775806']
 let sent
 await runQuery({FOP_API_CONTRACT:'1546',FOP_OPENAPI_ACCESS_TOKEN:'fixture',FOP_OPENAPI_IDENTITY:'fixture'},
  {operation:'order-list',...scope,ids,pageSize:100},async(_url,init)=>{
   sent=JSON.parse(init.body)
   return new Response(JSON.stringify({status:true,errorCode:'0',data:{rows:[],totalCount:0,lastPage:true,pageNo:1,pageSize:100}}))
  })
 assert.deepEqual(sent,{data:{org_number:scope.orgNumber,ids},pageNo:1,pageSize:100})
 assert.deepEqual(buildRequest('order-list',{...scope,id:ids[0]},'1546').body.data.ids,[ids[0]])
})
test('1546 delivery notices retain old-created documents modified in the requested window',()=>{
 const {data}=buildRequest('delivery-notice',{...scope,...window}).body
 assert.equal(data.start_time,'1970-01-01 00:00:00')
 assert.equal(data.modifytime,window.startModifytime)
 assert.equal(data.end_modifytime,window.endModifytime)
 assert.equal(Object.hasOwn(data,'start_modifytime'),false)
 // An old document updated now must not be excluded by the separate creation lower bound.
 assert.ok('2026-01-01 00:00:00'>=data.start_time)
})
test('1546 allocation separates modification lower bound from its creation-time filter',()=>{
 const {data}=buildRequest('allocation',{...scope,...window}).body
 assert.equal(data.start_modifytime,'1970-01-01 00:00:00')
 assert.equal(data.modifytime,window.startModifytime)
 assert.equal(data.end_modifytime,window.endModifytime)
})
test('1546 allocation and delivery notice ID filters use the documented Long array',()=>{
 for(const op of ['allocation','delivery-notice'])assert.deepEqual(buildRequest(op,{...scope,...window,id:'2488445013168528384'}).body.data.id,['2488445013168528384'])
})
