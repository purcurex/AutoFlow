import test from 'node:test'
import assert from 'node:assert/strict'
import {captureCatalog,validateCatalogPage} from './workbench-authorized-catalog-capture.mjs'
const scope=()=>({pageNo:1,pageSize:100,seen:new Set(),companyId:'100000',orgNumber:'hyperzone.test'})
const fixture=()=>({status:true,errorCode:'0',data:{filter:"[org.id = 100000 AND org.number = 'hyperzone.test' AND org.name = '杭州华智云服科技有限公司']",pageNo:1,pageSize:100,totalCount:1,lastPage:true,rows:[{id:'9007199254740993',createorg_id:'100000'}]}})
test('accepts company-scoped complete pages including Chinese organization name',()=>assert.equal(validateCatalogPage(fixture(),scope()),1))
test('receipt initialization sends the required time range without changing company scope',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'hz-receipt-range-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const identity={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const listBounds={startTime:'1970-01-01 00:00:00',endTime:'2026-11-27 00:00:00'}
 const {buildRequest}=await import('./fop-workbench-openapi.mjs')
 const manifest=await captureCatalog(async ({operation,saveResponse,...options})=>{
  const {body}=buildRequest(operation,options)
  assert.deepEqual(body.data,{org_number:identity.orgNumber,start_time:listBounds.startTime,end_time:listBounds.endTime})
  const result=fixture()
  result.data.filter=result.data.filter.replace(']'," AND createtime >= '1970-01-01 00:00:00']")
  return {report:{success:true},raw:JSON.stringify(result)}
 },'receipt',dir,identity,undefined,{defaultPageSize:100,listBounds})
 assert.equal(manifest.complete,true,manifest.error)
 assert.equal(loadCatalog(dir,identity).rows.length,1)
})
test('rejects duplicate IDs, scope mismatch, changed totals and incomplete final page',()=>{
 for(const mode of ['duplicate','company','total','missing','or']){const b=fixture(),s=scope();if(mode==='duplicate')s.seen.add(b.data.rows[0].id);if(mode==='company')b.data.rows[0].createorg_id='200000';if(mode==='total')s.total=2;if(mode==='missing')b.data.rows=[];if(mode==='or')b.data.filter+=" OR org.id = 200000";assert.throws(()=>validateCatalogPage(b,s),undefined,mode)}
})
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {loadCatalog} from './workbench-authorized-catalog-import.mjs'
test('offline import rejects edited captures and unfinished scans before database writes',t=>{
 const dir=mkdtempSync(join(tmpdir(),'hz-catalog-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const raw=JSON.stringify(fixture()),file='page-0001.json',identity={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'};
 const m={...identity,operation:'receipt',complete:true,rows:1,pages:[{file,sha256:createHash('sha256').update(raw).digest('hex')}]};writeFileSync(join(dir,file),raw);writeFileSync(join(dir,'manifest.json'),JSON.stringify(m));assert.equal(loadCatalog(dir,identity).rows.length,1);
 writeFileSync(join(dir,file),raw+' ');assert.throws(()=>loadCatalog(dir,identity),/hash/);writeFileSync(join(dir,file),raw);writeFileSync(join(dir,'manifest.json'),JSON.stringify({...m,complete:false}));assert.throws(()=>loadCatalog(dir,identity),/scope/)
})
import {catalogFingerprint} from './workbench-authorized-catalog-import.mjs'
test('unchanged catalogues ignore record/key order but retain business changes',()=>{
 const a=[{id:'1',amount:2},{id:'2',amount:3}],b=[{amount:3,id:'2'},{amount:2,id:'1'}];assert.equal(catalogFingerprint(a),catalogFingerprint(b));assert.notEqual(catalogFingerprint(a),catalogFingerprint([{id:'1',amount:9},a[1]]))
})

test('recaptures all four catalogue types by ID and refuses an incomplete detail batch',async t=>{
 const root=mkdtempSync(join(tmpdir(),'hz-catalog-ids-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const identity={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const ids=['9007199254740993','9007199254740995']
 const success=data=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data})})
 for(const [operation,billType] of [['stock','stock'],['purchase','purchase'],['purchase-requisition','purchaseApply'],['rma','afterSale']]){
  const directory=join(root,operation),calls=[]
  const capture=await captureCatalog(async opts=>{
   calls.push(opts)
   if(opts.operation==='bill-ids')return success({orgNumber:identity.orgNumber,billType,total:'2',ids})
   return success({pageNo:1,pageSize:opts.pageSize,totalCount:opts.ids.length,lastPage:true,
    rows:opts.ids.map(id=>({id,org_id:identity.companyId,org_number:identity.orgNumber}))})
  },operation,directory,identity)
  assert.equal(capture.complete,true)
  assert.deepEqual(calls[0],{operation:'bill-ids',orgNumber:identity.orgNumber,billType,saveResponse:true})
  assert.deepEqual(calls.slice(1).flatMap(call=>call.ids),ids)
  assert.deepEqual(loadCatalog(directory,identity).rows.map(row=>row.id),ids)
 }
 const directory=join(root,'incomplete')
 const partial=await captureCatalog(async opts=>opts.operation==='bill-ids'
  ?success({orgNumber:identity.orgNumber,billType:'purchase',total:'2',ids})
  :success({pageNo:1,pageSize:opts.pageSize,totalCount:1,lastPage:true,rows:[{id:ids[0]}]}),
 'purchase',directory,identity)
 assert.equal(partial.complete,false)
 assert.equal(partial.error,'catalog_id_batch_incomplete')
 assert.throws(()=>loadCatalog(directory,identity),/catalog_scope_mismatch/)
})

test('midnight catalogue uses the cutoff alone for all six ID directories', async t => {
 const root=mkdtempSync(join(tmpdir(),'hz-catalog-cutoff-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const identity={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const cutoff='2026-11-27 00:00:00'
 const types={dispatch:'shipment',allocation:'allocation',purchase:'purchase',rma:'afterSale',stock:'stock','purchase-requisition':'purchaseApply'}
 const {buildRequest}=await import('./fop-workbench-openapi.mjs')
 for(const [operation,billType] of Object.entries(types)){
  const directory=join(root,operation)
  const result=await captureCatalog(async ({operation:api,saveResponse,...params})=>{
   const request=buildRequest(api,params)
   if(api==='bill-ids'){
    assert.deepEqual(request.body.query,{orgNumber:identity.orgNumber,billType,endCreatetime:cutoff})
    return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{orgNumber:identity.orgNumber,billType,total:'1',ids:['123']}})}
   }
   assert.deepEqual(request.body.data.id,operation==='allocation'?'123':['123'])
   return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:{pageNo:1,pageSize:params.pageSize,totalCount:1,lastPage:true,rows:[{id:'123',createtime:'2026-11-26 23:59:59'}]}})}
  },operation,directory,identity,{toExclusive:cutoff,modifiedThrough:cutoff})
  assert.equal(result.complete,true,result.error)
  assert.equal(loadCatalog(directory,identity).rows.length,1)
 }
})

test('scheduled catalogue windows use modification IDs and accept a newer detail version', async t => {
 const root=mkdtempSync(join(tmpdir(),'hz-catalog-incremental-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const scope={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const window={selection:'modified',from:'2026-11-27 00:00:00',toExclusive:'2026-11-27 01:00:00'}
 const seen=[]
 const result=await captureCatalog(async options=>{
  seen.push(options)
  const data=options.operation==='bill-ids'
   ?{orgNumber:scope.orgNumber,billType:'inbound',total:'1',ids:['123']}
   :{pageNo:1,pageSize:100,totalCount:1,lastPage:true,rows:[{id:'123',modifytime:'2026-11-27 01:10:00'}]}
  return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data})}
 },'inbound',root,scope,undefined,{scheduledWindow:window,detailPageSize:100})
 assert.equal(result.complete,true,result.error)
 assert.equal(seen[0].startModifytime,window.from)
 assert.equal(seen[0].endModifytime,window.toExclusive)
 assert.equal(seen[0].startCreatetime,undefined)
 assert.deepEqual(seen[1].ids,['123'])
 assert.equal(loadCatalog(root,scope).rows.length,1)
})

test('replays split detail pages without losing ID order or counts', async t => {
 const root=mkdtempSync(join(tmpdir(),'hz-catalog-split-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const scope={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const window={selection:'modified',from:'2026-11-27 00:00:00',toExclusive:'2026-11-27 01:00:00'}
 const requests=[]
 const result=await captureCatalog(async options=>{
  requests.push(options.ids)
  if(options.ids?.length===2)return {report:{success:false,errorCategory:'response-too-large'},raw:null}
  const data=options.operation==='bill-ids'
   ?{orgNumber:scope.orgNumber,billType:'inbound',total:'2',ids:['123','124']}
   :{pageNo:1,pageSize:1,totalCount:1,lastPage:true,rows:[{id:options.ids[0],modifytime:'2026-11-27 00:30:00'}]}
  return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data})}
 },'inbound',root,scope,undefined,{scheduledWindow:window,detailPageSize:100})
 assert.equal(result.complete,true,result.error)
 assert.deepEqual(requests,[undefined,['123','124'],['123'],['124']])
 assert.deepEqual(loadCatalog(root,scope).rows.map(row=>row.id),['123','124'])
})

test('persists and publishes each validated catalogue detail page before capture completes', async t=>{
 const root=mkdtempSync(join(tmpdir(),'hz-catalog-page-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const scope={tenantId:'tenant',companyId:'100000',orgNumber:'hyperzone.test'}
 const window={selection:'modified',from:'2026-11-27 00:00:00',toExclusive:'2026-11-27 01:00:00'}
 const committed=[]
 const result=await captureCatalog(async options=>{
  if(options.ids?.[0]==='124')return {report:{success:false,errorCategory:'business-error'},raw:null}
  const data=options.operation==='bill-ids'
   ?{orgNumber:scope.orgNumber,billType:'inbound',total:'2',ids:['123','124']}
   :{pageNo:1,pageSize:1,totalCount:1,lastPage:true,rows:[{id:'123',modifytime:'2026-11-27 00:30:00'}]}
  return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data})}
 },'inbound',root,scope,undefined,{scheduledWindow:window,detailPageSize:1,onBatch:async page=>{
  assert.equal(page.m.complete,false)
  committed.push(...page.rows.map(row=>row.id))
 }})
 assert.equal(result.complete,false)
 assert.deepEqual(committed,['123'])
})

test('accepts unified exact numeric company scope and rejects other or multiple companies',()=>{
 const b=fixture();b.data.filter='[org in (100000) AND 1 = 1]';assert.equal(validateCatalogPage(b,scope()),1)
 for(const filter of ['[org in (200000) AND 1 = 1]','[org in (100000,200000)]','[org in (100000) OR 1 = 1]']){b.data.filter=filter;assert.throws(()=>validateCatalogPage(b,scope()))}
})

test('incremental catalogue persists both directories, deduplicates details and replays offline',async t=>{
 const root=mkdtempSync(join(tmpdir(),'hz-dual-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 const identity={tenantId:'t',companyId:'100000',orgNumber:'hyperzone'}
 const window={selection:'modified',includeCreated:true,from:'2026-12-03 17:00:00',toExclusive:'2026-12-03 18:00:00',watermark:'2026-12-03T10:00:00Z'}
 const calls=[]
 const m=await captureCatalog(async args=>{
  calls.push(args)
  const data=args.operation==='bill-ids'?{orgNumber:'hyperzone',billType:'receipt',ids:args.startCreatetime?['11','22']:['11'],total:args.startCreatetime?'2':'1'}:
   {pageNo:1,pageSize:100,totalCount:2,lastPage:true,rows:[{id:'11',modifytime:'2026-12-03 17:10:00'},{id:'22',createtime:'2026-12-03 17:20:00',modifytime:null}]}
  return {report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data})}
 },'receipt',root,identity,undefined,{scheduledWindow:window,detailPageSize:100})
 assert.equal(m.complete,true,m.error)
 assert.equal(calls.length,3)
 assert.deepEqual(calls[2].ids,['11','22'])
 assert.equal(loadCatalog(root,identity).rows.length,2)
})
test('final catalogue publication failure leaves capture incomplete for retry',async t=>{
 const root=mkdtempSync(join(tmpdir(),'hz-final-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 const identity={tenantId:'t',companyId:'100000',orgNumber:'hyperzone'}
 const m=await captureCatalog(async args=>({report:{success:true},raw:JSON.stringify({status:true,errorCode:'0',data:args.operation==='bill-ids'?{orgNumber:'hyperzone',billType:'receipt',ids:['11'],total:'1'}:{pageNo:1,pageSize:100,totalCount:1,lastPage:true,rows:[{id:'11',modifytime:'2026-12-03 17:10:00'}]}})}),'receipt',root,identity,undefined,{scheduledWindow:{selection:'modified',from:'2026-12-03 17:00:00',toExclusive:'2026-12-03 18:00:00'},detailPageSize:100,onBatch:async()=>{throw Error('catalog_batch_import_failed')}})
 assert.equal(m.complete,false)
 assert.equal(m.error,'catalog_batch_import_failed')
})
