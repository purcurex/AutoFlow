import { createHash, randomUUID } from 'node:crypto'
import { DataSource, QueryRunner } from 'typeorm'
import { publishFulfillmentPage, publishRelatedTimestampPage, publishTimestampProjections, type PublicationProgress } from './timestamp-projection-publisher'
import { TIMESTAMP_PROJECTION_KINDS } from './timestamp-projection-normalizer'
import { rebuildCollectedChain, chainSourceSignature } from './collected-chain-storage'
import { normalizeCollectedOrder } from '../fop-data/collected-order-normalizer'
import { retainCapturedStoreName } from '../fop-data/collected-store-name'
import { assertOutboundFieldCoverage } from '../fop-data/collected-outbound-supplement'
import { advanceLocalReadVersion } from './local-read-version'
import { sourceTime, type TimestampScope, type TimestampSession, type TimestampStore, type TimestampDocument, type TimestampMode, type TimestampQuery } from './timestamp-sync'

type Row=Record<string,any>
const mergeCounts=()=>({inserted:0,updated:0,unchanged:0,sameTimeChanged:0,keptNewer:0})
function canonical(value:unknown):string {
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as Row)[k])).join(',')+'}'
 return JSON.stringify(value)
}
export const timestampPayloadDigest=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex')

/** One session lock covers capture and merge. A crashed process loses its lock, never its W. */
export class TimestampPostgresStore implements TimestampStore {
 constructor(private readonly db:DataSource,private readonly progress?:PublicationProgress,private readonly deferPublication=false,private readonly configuredDeferredPurchases:readonly string[]=[]){}
 async exclusive<T>(scope:TimestampScope,work:(session:TimestampSession)=>Promise<T>):Promise<T>{
  const q=this.db.createQueryRunner();await q.connect()
  // Batch-wide serialization also protects shared order relations across entity workers.
  const key=`timestamp:${scope.batchId}`;let locked=false
  try{
   const [lock]=await q.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked',[key])
   if(!lock.locked)throw Error('timestamp_scope_busy');locked=true
   const [batch]=await q.query("SELECT * FROM hz_fop_collected_batches WHERE id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active'",[scope.batchId,scope.tenantId,scope.companyId])
   if(!batch)throw Error('timestamp_batch_scope_invalid')
   await q.query("UPDATE hz_fop_timestamp_runs SET state='failed',error_code='timestamp_interrupted',finished_at=now() WHERE batch_id=$1 AND state='running'",[scope.batchId])
   return await work(new PgTimestampSession(q,scope,this.progress,this.deferPublication,this.configuredDeferredPurchases))
  }finally{
   if(q.isTransactionActive)await q.rollbackTransaction()
   try{if(locked)await q.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key])}finally{await q.release()}
  }
 }
}

export async function flushTimestampProjections(db:DataSource,scope:TimestampScope,progress?:PublicationProgress){
 const started=performance.now()
 let commitStarted=started
 const result=await db.transaction(async manager=>{
  const [lock]=await manager.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',[`timestamp:${scope.batchId}`])
  if(!lock?.locked)throw Error('timestamp_scope_busy')
  const [batch]=await manager.query("SELECT * FROM hz_fop_collected_batches WHERE id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active' FOR UPDATE",[scope.batchId,scope.tenantId,scope.companyId])
  if(!batch)throw Error('timestamp_batch_scope_changed')
  const projectionStarted=performance.now()
  const publication=await publishTimestampProjections(manager.queryRunner!,scope,progress)
  progress?.({phase:'projection_finished',processed:publication.applied,total:publication.applied,elapsedMs:Math.round(performance.now()-projectionStarted)})
  if(!publication.available){commitStarted=performance.now();return publication}
  await manager.query(`UPDATE hz_fop_collected_batches b SET
   row_count=(SELECT count(*) FROM hz_fop_collected_orders WHERE batch_id=b.id),
   metadata=jsonb_set(b.metadata,'{timestampSync}',coalesce((
    SELECT jsonb_object_agg(e.key,e.value||jsonb_build_object(
     'state',CASE WHEN p.n>0 THEN 'projection_pending' ELSE 'applied' END,
     'pendingProjection',p.n,'publicationPending',p.n>0,
     'presentation',CASE WHEN p.n>0 THEN 'partial_local_projection' ELSE 'current_local_projection' END,
     'publishedWatermark',CASE WHEN p.n=0 AND e.value->>'captureIncomplete' IS DISTINCT FROM 'true'
       THEN coalesce(to_jsonb(e.value->>'watermark'),e.value->'publishedWatermark') ELSE e.value->'publishedWatermark' END))
    FROM jsonb_each(b.metadata->'timestampSync') e
    CROSS JOIN LATERAL (SELECT count(*)::int n FROM hz_fop_timestamp_projection_tasks t
      WHERE t.batch_id=b.id AND t.entity_code=e.key AND t.state='pending') p
   ),'{}'::jsonb)) WHERE b.id=$1 AND b.metadata ? 'timestampSync'`,[scope.batchId])
  await manager.query(`UPDATE hz_fop_timestamp_runs r SET state='applied'
   FROM hz_fop_collected_batches b
   WHERE b.id=$1 AND r.batch_id=b.id AND r.state='projection_pending'
     AND b.metadata->'timestampSync'->r.entity_code->>'runId'=r.id::text
     AND b.metadata->'timestampSync'->r.entity_code->>'state'='applied'`,[scope.batchId])
  if(publication.rebuildChain||batch.metadata?.timestampFulfillmentPartial||batch.metadata?.timestampRelatedPartial){
   await manager.query("UPDATE hz_fop_collected_batches SET metadata=metadata-'timestampFulfillmentPartial'-'timestampRelatedPartial' WHERE id=$1",[scope.batchId])
   progress?.({phase:'rebuild_relations',processed:0,total:publication.applied})
   const relationStarted=performance.now()
   await rebuildCollectedChain(manager,scope.batchId)
   progress?.({phase:'relations_finished',processed:publication.affectedOrders??0,total:publication.affectedOrders??0,elapsedMs:Math.round(performance.now()-relationStarted)})
  }else{
   const [updated]=await manager.query('SELECT * FROM hz_fop_collected_batches WHERE id=$1',[scope.batchId])
   await manager.query('UPDATE hz_fop_collected_chains SET source_signature=$2 WHERE batch_id=$1 AND source_signature=$3',[scope.batchId,chainSourceSignature(updated),chainSourceSignature(batch)])
  }
  commitStarted=performance.now()
  return publication
 })
 progress?.({phase:'publication_committed',processed:result.applied,total:result.applied,elapsedMs:Math.round(performance.now()-commitStarted)})
 return result
}

class PgTimestampSession implements TimestampSession {
 private hasDependentSnapshot=false
 constructor(private readonly q:QueryRunner,private readonly scope:TimestampScope,private readonly progress:PublicationProgress|undefined,private readonly deferPublication:boolean,private readonly configuredDeferredPurchases:readonly string[]){}
 private get identity(){return [this.scope.batchId,this.scope.entityCode]}
 async deferredPurchaseIds(){
  const [batch]=await this.q.query("SELECT metadata->'timestampDeferredPurchaseIds' AS deferred FROM hz_fop_collected_batches WHERE id=$1",[this.scope.batchId])
  return [...Object.keys(batch?.deferred??{}),...this.configuredDeferredPurchases]
 }
 async checkpoint(){const [row]=await this.q.query('SELECT watermark FROM hz_fop_timestamp_state WHERE batch_id=$1 AND entity_code=$2',this.identity);return row?.watermark??null}
 async replayComplete(mode:TimestampMode,checkpoint:string|null){
  if(mode==='reconcile')return null
  const candidates:Row[]=await this.q.query(`SELECT r.id,r.upper_bound,r.row_count,r.page_count,p.query
   FROM hz_fop_timestamp_runs r JOIN hz_fop_timestamp_pages p ON p.run_id=r.id AND p.page_index=r.page_count-1
   WHERE r.batch_id=$1 AND r.entity_code=$2 AND r.mode=$3 AND r.state='failed'
     AND p.query ? 'replay' AND (p.query->>'verifiedTotal')::int=r.row_count
   ORDER BY r.started_at DESC LIMIT 1`,[...this.identity,mode])
  const run=candidates[0],replay=run?.query?.replay
  if(!replay||!run.upper_bound||run.query.to!==run.upper_bound||!replay.metadata)return null
  if(checkpoint===null?replay.checkpoint!==null:
    !replay.checkpoint||sourceTime(replay.checkpoint)!==sourceTime(checkpoint)||sourceTime(run.upper_bound)<=sourceTime(checkpoint))return null
  await this.q.query("UPDATE hz_fop_timestamp_runs SET state='running',error_code=NULL,finished_at=NULL WHERE id=$1 AND state='failed'",[run.id])
  try{
   const result=await this.commit(run.id,run.upper_bound,[],false,replay.metadata)
   return {...result,pages:run.page_count,rows:run.row_count,replayed:true}
  }catch(error){
   await this.fail(run.id,'timestamp_replay_failed')
   throw error
  }
 }
 async lastFullCapture(){const [row]=await this.q.query("SELECT finished_at FROM hz_fop_timestamp_runs WHERE batch_id=$1 AND entity_code=$2 AND mode IN ('initialize','reconcile') AND state IN ('applied','projection_pending') ORDER BY finished_at DESC LIMIT 1",this.identity);return row?.finished_at?new Date(row.finished_at).toISOString():null}
 async start(mode:TimestampMode,lower:string|null,upper:string|null){
  const id=randomUUID()
  await this.q.query("INSERT INTO hz_fop_timestamp_runs(id,batch_id,entity_code,mode,state,lower_bound,upper_bound) VALUES($1,$2,$3,$4,'running',$5,$6)",[id,...this.identity,mode,lower,upper]);return id
 }
 async stage(runId:string,rows:TimestampDocument[],query:TimestampQuery){
  await this.q.startTransaction()
  try{
   const [run]=await this.q.query("SELECT page_count,row_count FROM hz_fop_timestamp_runs WHERE id=$1 AND batch_id=$2 AND entity_code=$3 AND state='running' FOR UPDATE",[runId,...this.identity])
   if(!run||run.row_count+rows.length>200000)throw Error('timestamp_staging_limit')
   let published:number|undefined,mergeMs:number|undefined,publishMs:number|undefined
   let pageQuery:Record<string,unknown>={...query}
   if(query.skippedOversizedIds?.length){
    if(this.scope.entityCode!=='hzkj_purorderbill')throw Error('timestamp_invalid_skipped_purchase_id')
    const excluded=Object.fromEntries(query.skippedOversizedIds.map(id=>[id,'timestamp_detail_response_too_large']))
    await this.q.query(`UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampDeferredPurchaseIds}',
     coalesce(metadata->'timestampDeferredPurchaseIds','{}'::jsonb)||$2::jsonb) WHERE id=$1
     AND NOT (coalesce(metadata->'timestampDeferredPurchaseIds','{}'::jsonb) @> $2::jsonb)`,[this.scope.batchId,JSON.stringify(excluded)])
   }
   if(this.deferPublication&&query.pagination==='ordinary'&&Object.prototype.hasOwnProperty.call(TIMESTAMP_PROJECTION_KINDS,this.scope.entityCode)){
    const [batch]=await this.q.query("SELECT id FROM hz_fop_collected_batches WHERE id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active' FOR UPDATE",[this.scope.batchId,this.scope.tenantId,this.scope.companyId])
    if(!batch)throw Error('timestamp_batch_scope_changed')
    const counts=mergeCounts()
    const mergeStarted=performance.now()
    const changed=rows.length?await this.mergeSourcePage(rows,runId,false,true,counts):0
    mergeMs=Math.round(performance.now()-mergeStarted)
    const fulfillment=this.scope.entityCode==='hzkj_orders'
    const publisher=fulfillment?publishFulfillmentPage:publishRelatedTimestampPage
    const publishStarted=performance.now()
    published=changed?await publisher(this.q,this.scope,runId,rows.map(row=>row.id)):0
    publishMs=Math.round(performance.now()-publishStarted)
    if(published)await this.q.query("UPDATE hz_fop_collected_batches SET metadata=metadata||jsonb_build_object($2::text,true) WHERE id=$1",
     [this.scope.batchId,fulfillment?'timestampFulfillmentPartial':'timestampRelatedPartial'])
    pageQuery={...pageQuery,mergedPage:{changed,published,...counts}}
   }
   await this.q.query('INSERT INTO hz_fop_timestamp_pages(run_id,page_index,query,documents,payload_hash) VALUES($1,$2,$3,$4,$5)',[runId,run.page_count,JSON.stringify(pageQuery),JSON.stringify(rows),timestampPayloadDigest(rows)])
   await this.q.query('UPDATE hz_fop_timestamp_runs SET page_count=page_count+1,row_count=row_count+$2 WHERE id=$1',[runId,rows.length])
   const commitStarted=performance.now()
   await this.q.commitTransaction()
   if(published!==undefined)this.progress?.({phase:'page_published',processed:published,total:rows.length,mergeMs,publishMs,commitMs:Math.round(performance.now()-commitStarted)})
  }catch(e){await this.q.rollbackTransaction();throw e}
 }
 async ids(){
  const rows=await this.q.query('SELECT source_id FROM hz_fop_timestamp_documents WHERE batch_id=$1 AND entity_code=$2 AND NOT removed',this.identity)
  // First initialization must reconcile the already displayed snapshot, not only the new mirror.
  if(this.scope.entityCode==='hzkj_orders')rows.push(...await this.q.query('SELECT source_id FROM hz_fop_collected_orders WHERE batch_id=$1',[this.scope.batchId]))
  return [...new Set<string>(rows.map((r:Row)=>r.source_id))]
 }
 async fail(runId:string,code:string){await this.q.query("UPDATE hz_fop_timestamp_runs SET state='failed',error_code=$2,finished_at=now() WHERE id=$1 AND state='running'",[runId,code])}
 private async priorPublishedRaw(id:string){
  if(this.scope.entityCode==='hzkj_orders')return (await this.q.query('SELECT raw FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id=$2',[this.scope.batchId,id]))[0]?.raw??null
  const kind=(TIMESTAMP_PROJECTION_KINDS as Record<string,string>)[this.scope.entityCode]
  if(!kind)return null
  const [{present}]=await this.q.query("SELECT to_regclass('hz_fop_collected_entities') IS NOT NULL AS present")
  return present?(await this.q.query('SELECT raw FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type=$2 AND source_id=$3',[this.scope.batchId,kind,id]))[0]?.raw??null:null
 }
 private async project(d:TimestampDocument|null,id:string,runId:string,previous:Row|null){
  const supported=this.scope.entityCode==='hzkj_orders'
  if(supported&&previous){
   const owner=(r:Row|null)=>r?.hzkj_operator?.id??r?.hzkj_operator_id??null
   if(!d||owner(previous)!==owner(d.raw))await this.q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampOwnershipPending}','true'::jsonb) WHERE id=$1",[this.scope.batchId])
  }
  // Linked snapshots must remain a coherent old generation until their projectors are connected.
  // Publishing only a new header would mix current ownership/status with stale allocations/RMA.
  if(supported&&!this.hasDependentSnapshot){
   if(!d)await this.q.query('DELETE FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id=$2',[this.scope.batchId,id])
   else{
    if(d.raw.id!==d.id || !Array.isArray(d.raw.hzkj_orders_billentry))throw Error('timestamp_fulfillment_shape_invalid')
    const [priorOrder]=await this.q.query('SELECT source_id,order_number,raw,display FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id=$2 FOR UPDATE',[this.scope.batchId,id])
    assertOutboundFieldCoverage(d.raw,priorOrder?.raw??previous??{})
    const row=retainCapturedStoreName(normalizeCollectedOrder(d.raw,{companyId:this.scope.companyId}),priorOrder)
    row.display.dataQuality={...row.display.dataQuality,mode:'timestamp',reasons:['eventual_timestamp_capture','linked_workbench_facts_require_reprojection']}
    // Do not retain facts derived from a different parent/ownership version.
    const columns=Object.keys(row),quoted=columns.map(k=>'"'+k+'"')
    await this.q.query(`INSERT INTO hz_fop_collected_orders(batch_id,${quoted.join(',')}) VALUES($1,${columns.map((_,i)=>'$'+(i+2)).join(',')})
      ON CONFLICT(batch_id,source_id) DO UPDATE SET ${quoted.filter(k=>k!=='"source_id"').map(k=>k+'=excluded.'+k).join(',')}`,
      [this.scope.batchId,...columns.map(k=>typeof (row as Row)[k]==='object'&&(row as Row)[k]!==null?JSON.stringify((row as Row)[k]):(row as Row)[k])])
   }
   await advanceLocalReadVersion(this.q,this.scope.batchId)
  }
  // Even a refreshed fulfillment header still needs related entity/analytics projection.
  // Preserve earliest previous state while pending, so A→B→C cannot lose A's old relation.
  await this.q.query(`INSERT INTO hz_fop_timestamp_projection_tasks(batch_id,entity_code,source_id,run_id,state,reason,previous_raw,current_raw,removed)
   VALUES($1,$2,$3,$4,'pending',$5,$6,$7,$8) ON CONFLICT(batch_id,entity_code,source_id) DO UPDATE SET
   run_id=excluded.run_id,state='pending',reason=excluded.reason,
   previous_raw=CASE WHEN hz_fop_timestamp_projection_tasks.state='pending' THEN hz_fop_timestamp_projection_tasks.previous_raw ELSE excluded.previous_raw END,
   current_raw=excluded.current_raw,removed=excluded.removed,updated_at=now()`,
   [...this.identity,id,runId,supported?'related_projection_pending':'entity_projection_not_connected',previous?JSON.stringify(previous):null,d?JSON.stringify(d.raw):null,!d])
 }
 private async mergeSourcePage(documents:TimestampDocument[],runId:string,authoritative:boolean,keepNewer:boolean,counts:{inserted:number;updated:number;unchanged:number;sameTimeChanged:number;keptNewer:number}){
  const ids=documents.map(d=>d.id)
  const priors:Row[]=await this.q.query('SELECT * FROM hz_fop_timestamp_documents WHERE batch_id=$1 AND entity_code=$2 AND source_id=ANY($3::text[]) FOR UPDATE',[...this.identity,ids])
  const byId=new Map(priors.map(row=>[row.source_id,row]))
  const needsFallback=ids.filter(id=>!byId.get(id)?.raw)
  const fulfillment=this.scope.entityCode==='hzkj_orders'
  const kind=(TIMESTAMP_PROJECTION_KINDS as Record<string,string>)[this.scope.entityCode]
  const fallback:Row[]=!needsFallback.length?[]:fulfillment
   ?await this.q.query('SELECT source_id,raw FROM hz_fop_collected_orders WHERE batch_id=$1 AND source_id=ANY($2::text[])',[this.scope.batchId,needsFallback])
   :kind?await this.q.query('SELECT source_id,raw FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type=$2 AND source_id=ANY($3::text[])',[this.scope.batchId,kind,needsFallback]):[]
  const published=new Map(fallback.map(row=>[row.source_id,row.raw]))
  const changes:Row[]=[]
  const owner=(r:Row|null)=>r?.hzkj_operator?.id??r?.hzkj_operator_id??null
  let ownershipChanged=false
  for(const d of documents){
   const prior=byId.get(d.id),hash=timestampPayloadDigest(d.raw)
   const fallbackRaw=published.get(d.id)
   if(!prior&&keepNewer&&fallbackRaw){
    const original=fallbackRaw.modifytime??fallbackRaw.createtime
    if(typeof original==='string'&&original){
     const iso=original.replace(' ','T')
     const localTime=/(Z|[+-]\d\d:\d\d)$/.test(iso)?iso:iso+'+08:00'
     let timestamp:bigint|undefined
     try{timestamp=sourceTime(localTime)}catch{/* Legacy documents may omit a usable source time. */}
     if(timestamp!==undefined&&sourceTime(d.modifiedAt??d.createdAt)<timestamp){counts.keptNewer++;continue}
    }
   }
   if(prior&&!prior.removed&&prior.payload_hash===hash&&prior.created_at===d.createdAt&&prior.modified_at===d.modifiedAt){counts.unchanged++;continue}
   if(prior&&!prior.removed&&sourceTime(d.modifiedAt??d.createdAt)<sourceTime(prior.modified_at??prior.created_at)){
    if(prior.last_run_id===runId||keepNewer){counts.keptNewer++;continue}
    if(!authoritative)throw Error('timestamp_older_source_conflict')
   }
   const previous=prior?.raw??published.get(d.id)??null
   if(prior&&!prior.removed&&prior.payload_hash!==hash&&d.modifiedAt&&prior.modified_at&&
    sourceTime(d.modifiedAt)===sourceTime(prior.modified_at))counts.sameTimeChanged++
   if(previous)counts.updated++
   else counts.inserted++
   ownershipChanged ||= fulfillment&&!!previous&&owner(previous)!==owner(d.raw)
   changes.push({id:d.id,company:d.companyId,created:d.createdAt,modified:d.modifiedAt,raw:d.raw,hash,previous})
  }
  if(!changes.length)return 0
  const params=[...this.identity,runId,JSON.stringify(changes)]
  await this.q.query(`INSERT INTO hz_fop_timestamp_documents(batch_id,entity_code,last_run_id,source_id,company_id,created_at,modified_at,raw,payload_hash)
   SELECT $1,$2,$3,id,company,created,modified,raw,hash FROM jsonb_to_recordset($4::jsonb) AS d(id text,company text,created text,modified text,raw jsonb,hash text)
   ON CONFLICT(batch_id,entity_code,source_id) DO UPDATE SET company_id=excluded.company_id,created_at=excluded.created_at,modified_at=excluded.modified_at,raw=excluded.raw,payload_hash=excluded.payload_hash,last_run_id=excluded.last_run_id,removed=false,captured_at=now()`,params)
  if(ownershipChanged)await this.q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampOwnershipPending}','true'::jsonb) WHERE id=$1",[this.scope.batchId])
  await this.q.query(`INSERT INTO hz_fop_timestamp_projection_tasks(batch_id,entity_code,run_id,source_id,state,reason,previous_raw,current_raw,removed)
   SELECT $1,$2,$3,id,'pending',$5,previous,raw,false FROM jsonb_to_recordset($4::jsonb) AS d(id text,previous jsonb,raw jsonb)
   ON CONFLICT(batch_id,entity_code,source_id) DO UPDATE SET run_id=excluded.run_id,state='pending',reason=excluded.reason,
   previous_raw=CASE WHEN hz_fop_timestamp_projection_tasks.state='pending' THEN hz_fop_timestamp_projection_tasks.previous_raw ELSE excluded.previous_raw END,
   current_raw=excluded.current_raw,removed=excluded.removed,updated_at=now()`,[...params,fulfillment?'related_projection_pending':'entity_projection_not_connected'])
  return changes.length
 }
 async commit(runId:string,watermark:string|null,deleted:string[],authoritative:boolean,captureMetadata:Record<string,unknown>={}){
  await this.q.startTransaction()
  try{
   const [batch]=await this.q.query("SELECT * FROM hz_fop_collected_batches WHERE id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active' FOR UPDATE",[this.scope.batchId,this.scope.tenantId,this.scope.companyId])
   if(!batch)throw Error('timestamp_batch_scope_changed')
   if(['ordinary_modified_pages','authorized_company_catalogue'].includes(String(captureMetadata.protocol)))this.hasDependentSnapshot=true
   for(const table of ['hz_fop_collected_entities','hz_fop_collected_analytics_facts']){
    const [{present}]=await this.q.query('SELECT to_regclass($1) IS NOT NULL AS present',[table])
    if(present){const [{found}]=await this.q.query(`SELECT EXISTS(SELECT 1 FROM ${table} WHERE batch_id=$1) AS found`,[this.scope.batchId]);if(found)this.hasDependentSnapshot=true}
   }
   const [run]=await this.q.query("SELECT * FROM hz_fop_timestamp_runs WHERE id=$1 AND batch_id=$2 AND entity_code=$3 AND state='running' FOR UPDATE",[runId,...this.identity])
   if(!run)throw Error('timestamp_run_unavailable')
   let changed=0,processed=0
   const keepNewer=['initialize','reconcile'].includes(run.mode)&&captureMetadata.selectionTime==='created'
   const counts=mergeCounts()
   this.progress?.({phase:"merge_source",processed,total:run.row_count})
   for(let page=0;page<run.page_count;page++){
    const [part]=await this.q.query('SELECT documents,payload_hash,query FROM hz_fop_timestamp_pages WHERE run_id=$1 AND page_index=$2',[runId,page])
    if(!part||timestampPayloadDigest(part.documents)!==part.payload_hash)throw Error('timestamp_staging_corrupt')
    const documents=part.documents as TimestampDocument[]
    const applied=part.query?.mergedPage??(this.scope.entityCode==='hzkj_orders'?part.query?.fulfilledPage:undefined)
    if(applied){
     changed+=applied.changed
     for(const key of Object.keys(counts) as (keyof typeof counts)[])counts[key]+=applied[key]
    }else if(this.hasDependentSnapshot&&(this.scope.entityCode==='hzkj_orders'||Object.prototype.hasOwnProperty.call(TIMESTAMP_PROJECTION_KINDS,this.scope.entityCode))&&new Set(documents.map(d=>d.id)).size===documents.length){
     changed+=await this.mergeSourcePage(documents,runId,authoritative,keepNewer,counts)
    }else for(const d of documents){
     const [prior]=await this.q.query('SELECT * FROM hz_fop_timestamp_documents WHERE batch_id=$1 AND entity_code=$2 AND source_id=$3 FOR UPDATE',[...this.identity,d.id])
     const hash=timestampPayloadDigest(d.raw)
     if(prior&&!prior.removed&&prior.payload_hash===hash&&prior.created_at===d.createdAt&&prior.modified_at===d.modifiedAt){counts.unchanged++;continue}
     if(prior&&!prior.removed&&sourceTime(d.modifiedAt??d.createdAt)<sourceTime(prior.modified_at??prior.created_at)){
      // A later stream can repeat an older version already superseded in this same run.
      if(prior.last_run_id===runId||keepNewer){counts.keptNewer++;continue}
      if(!authoritative)throw Error('timestamp_older_source_conflict')
     }
     const previous=prior?.raw??await this.priorPublishedRaw(d.id)
     await this.q.query(`INSERT INTO hz_fop_timestamp_documents(batch_id,entity_code,source_id,company_id,created_at,modified_at,raw,payload_hash,last_run_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(batch_id,entity_code,source_id) DO UPDATE SET company_id=excluded.company_id,
      created_at=excluded.created_at,modified_at=excluded.modified_at,raw=excluded.raw,payload_hash=excluded.payload_hash,last_run_id=excluded.last_run_id,removed=false,captured_at=now()`,
      [...this.identity,d.id,d.companyId,d.createdAt,d.modifiedAt,JSON.stringify(d.raw),hash,runId])
     await this.project(d,d.id,runId,previous??null);changed++
     if(prior&&!prior.removed&&prior.payload_hash!==hash&&d.modifiedAt&&prior.modified_at&&
      sourceTime(d.modifiedAt)===sourceTime(prior.modified_at))counts.sameTimeChanged++
     if(previous)counts.updated++
     else counts.inserted++
    }
    processed+=documents.length
    if((page+1)%5===0||page+1===run.page_count)this.progress?.({phase:'merge_source',processed,total:run.row_count})
   }
   for(const id of deleted){
    const [prior]=await this.q.query('SELECT raw FROM hz_fop_timestamp_documents WHERE batch_id=$1 AND entity_code=$2 AND source_id=$3',[...this.identity,id])
    const previous=prior?.raw??await this.priorPublishedRaw(id)
    await this.q.query(`INSERT INTO hz_fop_timestamp_documents(batch_id,entity_code,source_id,company_id,raw,payload_hash,last_run_id,removed)
     VALUES($1,$2,$3,$4,$5,$6,$7,true) ON CONFLICT(batch_id,entity_code,source_id) DO UPDATE SET removed=true,last_run_id=excluded.last_run_id,captured_at=now()`,[...this.identity,id,this.scope.companyId,JSON.stringify(previous??{}),timestampPayloadDigest(previous??{}),runId])
    await this.project(null,id,runId,previous??null);changed++
   }
   this.progress?.({phase:'build_projection',processed:0,total:run.row_count})
   const publication=!this.deferPublication&&['ordinary_modified_pages','authorized_company_catalogue'].includes(String(captureMetadata.protocol))?await publishTimestampProjections(this.q,this.scope,this.progress):null
   const [{count}]=await this.q.query("SELECT count(*)::int count FROM hz_fop_timestamp_projection_tasks WHERE batch_id=$1 AND entity_code=$2 AND state='pending'",this.identity)
   const state=count?'projection_pending':'applied'
   await this.q.query(`INSERT INTO hz_fop_timestamp_state(batch_id,entity_code,watermark) VALUES($1,$2,$3)
    ON CONFLICT(batch_id,entity_code) DO UPDATE SET watermark=excluded.watermark,updated_at=now()`,[...this.identity,watermark])
   await this.q.query('UPDATE hz_fop_timestamp_runs SET state=$2,finished_at=now() WHERE id=$1',[runId,state])
   const previousPublishedWatermark=batch.metadata?.timestampSync?.[this.scope.entityCode]?.publishedWatermark??null
   const publishedWatermark=watermark&&!count&&!this.deferPublication&&publication?.available&&!captureMetadata.captureIncomplete?watermark:previousPublishedWatermark
   const meta={...captureMetadata,runId,watermark,publishedWatermark,state,changed,...counts,pendingProjection:count,presentation:this.hasDependentSnapshot?'previous_snapshot':'primary_header_only',consistentSnapshot:false,capturedAt:new Date().toISOString()}
   if(publication){Object.assign(meta,{publicationPending:!publication.available||count>0,presentation:publication.available?(count?'partial_local_projection':'current_local_projection'):'previous_snapshot',publication})}
   for(const entity of publication?.publishedEntities??[]){if(entity===this.scope.entityCode)continue;const [{n}]=await this.q.query("SELECT count(*)::int n FROM hz_fop_timestamp_projection_tasks WHERE batch_id=$1 AND entity_code=$2 AND state='pending'",[this.scope.batchId,entity]);await this.q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,ARRAY['timestampSync',$2],coalesce(metadata->'timestampSync'->$2,'{}'::jsonb)||$3::jsonb) WHERE id=$1 AND metadata->'timestampSync' ? $2",[this.scope.batchId,entity,JSON.stringify({state:n?'projection_pending':'applied',pendingProjection:n,publicationPending:n>0,presentation:n?'partial_local_projection':'current_local_projection'})])}
   await this.q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{timestampSync}',coalesce(metadata->'timestampSync','{}'::jsonb)||$2::jsonb) WHERE id=$1",[this.scope.batchId,JSON.stringify({[this.scope.entityCode]:meta})])
   if(this.scope.entityCode==='hzkj_orders'||publication?.applied)await this.q.query('UPDATE hz_fop_collected_batches SET row_count=(SELECT count(*) FROM hz_fop_collected_orders WHERE batch_id=$1) WHERE id=$1',[this.scope.batchId])
   if(publication?.rebuildChain){
    this.progress?.({phase:'rebuild_relations',processed:0,total:run.row_count})
    await rebuildCollectedChain(this.q.manager,this.scope.batchId)
   }
   else if(!changed&&(this.deferPublication||publication?.available&&!publication.blocked.length)){
    // A no-change poll only moves capture metadata. Keep an already-current graph
    // usable without rebuilding it; never bless a graph that was stale beforehand.
    const [updatedBatch]=await this.q.query('SELECT * FROM hz_fop_collected_batches WHERE id=$1',[this.scope.batchId])
    await this.q.query('UPDATE hz_fop_collected_chains SET source_signature=$2,built_at=now() WHERE batch_id=$1 AND source_signature=$3',[this.scope.batchId,chainSourceSignature(updatedBatch),chainSourceSignature(batch)])
   }
   await this.q.commitTransaction()
   this.progress?.({phase:'committed',processed:run.row_count,total:run.row_count})
   return {...meta}
  }catch(error){await this.q.rollbackTransaction();throw error}
 }
}
