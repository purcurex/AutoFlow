import {mkdirSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {catalogOperations,captureCatalog,incrementalCatalogueBillTypes} from './workbench-authorized-catalog-capture.mjs'
import {importCatalogues} from './workbench-authorized-catalog-import.mjs'
import {syncScope,syncRuntimeRequire} from './workbench-sync-runtime.mjs'
import {seedRelationCompensation,refreshRelations,relationRefreshOptions,fatalRelationRead} from './workbench-automatic-relations.mjs'
import {repairReferencedCustomers} from './workbench-customer-reference-repair.mjs'
import {compensateDispatches} from './workbench-dispatch-compensation.mjs'
/** Shared scheduler lock spans working-table capture, projection and relation work.
 * These writes are not visible until the scheduler publishes hz_workbench_read. */
export async function runAutomaticCatalogues({config,db,batchId,prepared,enabled,operations=catalogOperations,manual=false,getSourceBlock=()=>null,now=()=>new Date()}){
 const rt=syncRuntimeRequire(config),scope={...syncScope(config),userId:config.FOP_KINGDEE_USER_ID,orgName:config.FOP_REPLICA_ORG_NAME||((config.FOP_REPLICA_TENANT_ID==='hyperzone.test')?'杭州华智云服科技有限公司':undefined)}
 const [b]=await db.query('SELECT metadata FROM hz_fop_collected_batches WHERE id=$1 AND state=\'active\'',[batchId]);if(!b)throw Error('timestamp_batch_scope_changed')
 const state={...b.metadata?.catalogSchedule},reports=[];let changed=false
 const cutoff=Math.floor((now().getTime()-120000)/1000)*1000
 const wall=ms=>new Date(ms+8*3600000).toISOString().slice(0,19).replace('T',' ')
 const saveState=()=>db.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{catalogSchedule}',$2::jsonb) WHERE id=$1 AND state='active'",[batchId,JSON.stringify(state)])
 for(const operation of operations){if(!enabled()||getSourceBlock())break
 const prior=state[operation];if(!manual&&Date.parse(prior?.nextAttemptAt)>now().getTime()){reports.push({operation,status:'backoff'});continue}
 let fatal,captureMs=0,sourceError
 const replaying=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(prior?.pendingCapture??'')
 let pendingCapture=replaying?prior.pendingCapture:undefined
 const captureId=pendingCapture??randomUUID()
 const dir=resolve(config.WORKBENCH_CAPTURE_DIRECTORY||'.runtime/automatic-catalog',batchId,captureId)
 try{
  if(operation==='customer-registrations'&&!scope.orgName)throw Error('catalog_organization_name_required')
  if(!replaying){
   mkdirSync(dir,{recursive:true,mode:0o700})
   let scheduledWindow
   if(incrementalCatalogueBillTypes[operation]){
    const checkpoint=Date.parse(prior?.watermark)
    if(Number.isFinite(checkpoint)&&checkpoint>=cutoff){reports.push({operation,status:'not_due'});continue}
    const upper=Number.isFinite(checkpoint)?Math.min(cutoff,checkpoint+7200000):cutoff
    scheduledWindow={selection:Number.isFinite(checkpoint)?'modified':'created',
     ...(Number.isFinite(checkpoint)?{from:wall(checkpoint-600000),includeCreated:true}:{}),
     toExclusive:wall(upper),watermark:new Date(upper).toISOString()}
   }
   const captureStart=Date.now()
   let manifest
   for(;;){
    const onBatch=scheduledWindow?async page=>{
     const [result]=await importCatalogues({config,db,directory:dir,only:[operation],page})
     if(!result?.imported)throw Error(result?.error||'catalog_batch_import_failed')
     changed ||= result.rows>0
     console.log(JSON.stringify({operation,status:'batch_staged',rows:result.rows,unresolved:result.unresolved}))
    }:undefined
    manifest=await captureCatalog(prepared.query,operation,resolve(dir,operation),scope,undefined,{scheduledWindow,detailPageSize:scheduledWindow?100:undefined,onBatch})
    if(!scheduledWindow||scheduledWindow.selection!=='modified'||manifest.sourceError?.stage!=='id_directory'&&manifest.error!=='catalog_page_limit'||
       !['catalog_response-too-large','catalog_page_limit'].includes(manifest.error))break
    const checkpoint=Date.parse(prior.watermark)
    const shorter=Math.floor((Date.parse(scheduledWindow.watermark)-checkpoint)/2000)*1000
    if(shorter<1000)break
    rmSync(dir,{recursive:true,force:true})
    const upper=checkpoint+shorter
    scheduledWindow={...scheduledWindow,toExclusive:wall(upper),watermark:new Date(upper).toISOString()}
   }
   captureMs=Date.now()-captureStart
   sourceError=manifest.sourceError
   if(!manifest.complete)throw Error(manifest.error||'catalog_incomplete')
   pendingCapture=captureId
   state[operation]={...prior,pendingCapture}
   await saveState()
  }
  const importStart=Date.now()
  const [result]=await importCatalogues({config,db,directory:dir,only:[operation]})
  if(!result?.imported)throw Error(result?.error||'catalog_import_failed')
  if(operation==='customer-registrations')result.customerReferences=await repairReferencedCustomers({
   db,batchId,scope,query:prepared.query,normalize:rt('fop-data/collected-customer-registration').normalizeCustomerRegistration,
   enabled:()=>enabled()&&!getSourceBlock(),
  })
  const importMs=Date.now()-importStart
  changed ||= !result.unchanged
  const status=result.consumptionIssue?'partial':'succeeded'
  state[operation]={checkedAt:now().toISOString(),rows:result.rows,failures:0,nextAttemptAt:null,status,
   ...(result.customerReferences?{customerReferences:result.customerReferences}:{}),
   ...(result.scheduledWindow?{watermark:result.consumptionIssue?prior?.watermark:result.scheduledWindow.watermark}:{}),
   ...(result.consumptionIssue?{error:result.consumptionIssue}: {})}
  await saveState()
  pendingCapture=undefined
  reports.push({...result,status,replayed:replaying,captureMs,importMs})
 }catch(error){
  const failures=(prior?.failures||0)+1
  const code=/^[a-z_]+$/.test(error.message)?error.message:'catalog_publish_failed'
  // Missing or invalid files cannot be replayed. Reacquire them on the next due attempt.
  if(['ENOENT','catalog_scope_mismatch','catalog_hash_mismatch','catalog_id_directory_invalid','catalog_id_manifest_invalid','catalog_count_mismatch','catalog_page_path'].includes(error.code??error.message))pendingCapture=undefined
  state[operation]={...prior,pendingCapture,status:'failed',failures,error:code,sourceError,
   nextAttemptAt:new Date(now().getTime()+Math.min(120,30*2**Math.min(failures-1,2))*60000).toISOString()}
  await saveState()
  reports.push({operation,status:'failed',error:code,sourceError,captureMs,replayed:replaying})
  if(fatalRelationRead(error.message))fatal=error
 }finally{
  if(!pendingCapture)rmSync(dir,{recursive:true,force:true})
 }
 if(fatal)throw fatal
 }
 if(enabled()&&!getSourceBlock())reports.push(await compensateDispatches({config,db,batchId,query:prepared.query,manual,enabled:()=>enabled()&&!getSourceBlock()}))
 // Rebuild once per catalogue cycle, including dirty sources left by interrupted publication.
 const [{count}]=await db.query('SELECT count(*)::int count FROM hz_fop_relation_dirty_sources WHERE batch_id=$1',[batchId]);
 if(changed||count||b.metadata?.catalogPartialPublication){
  const {rebuildCollectedChain}=rt('workbench-replica/collected-chain-storage')
  await db.transaction('REPEATABLE READ',async q=>{
   await q.query("UPDATE hz_fop_collected_batches SET metadata=metadata-'catalogPartialPublication' WHERE id=$1",[batchId])
   await rebuildCollectedChain(q,batchId)
  })
 }
 return {catalogues:reports}
}

// Called under the same worker lock only after the main read snapshot commits.
export async function runAutomaticRelations({config,db,batchId,prepared,enabled,deadlineMs,now=()=>new Date()}){
 const rt=syncRuntimeRequire(config)
 await seedRelationCompensation(db,batchId)
 const {normalizeApiRelations}=rt('workbench-replica/collected-api-relations')
 return refreshRelations({db,batchId,query:prepared.query,...relationRefreshOptions(config),normalize:normalizeApiRelations,enabled,deadlineMs,now})
}
