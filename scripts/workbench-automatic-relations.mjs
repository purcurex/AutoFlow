import {indexRelationDetails,relationDocument,relationEndpoint,relationBatchSize,validRelationNumber} from './fop-workbench-openapi.mjs'
// Scheduled relation reads. Only committed local facts are shown by page queries.
const roots=`SELECT batch_id,'fulfillment' AS root_kind,source_id AS root_id,order_number AS root_number
 FROM hz_fop_collected_orders WHERE batch_id=$1 AND order_number<>''
 UNION ALL SELECT batch_id,'stock',source_id,display->>'stockNumber' FROM hz_fop_collected_entities
 WHERE batch_id=$1 AND entity_type='stock_orders' AND display->>'stockNumber'<>''`
const liveTasks=`FROM hz_fop_relation_refresh q JOIN (${roots}) r USING(batch_id,root_kind,root_id,root_number)`
const defaultLimit=800
const snapshots=`LEFT JOIN hz_fop_collected_entities snapshot ON snapshot.batch_id=q.batch_id
 AND snapshot.entity_type='api_bill_relations' AND snapshot.source_id=q.root_kind||':'||q.root_id`
const pending=`(q.requested_version<>q.published_version OR q.checked_at IS NULL OR q.last_error IS NOT NULL)`

// Snapshot presence is independent of queue age. Reserve one in five slots for
// changed roots, spilling unused capacity in either direction. Legacy upgrades
// without a change signal use spare capacity only. Within each lane interleave
// backlog/recent (3:1) and fulfillment/stock (19:1) to prevent long runs of
// same-age fulfillment roots from blocking new arrivals or stock orders.
export function selectRelationTasks(db,batchId,limit,number=null,numbers=null){
 return db.query(`SELECT * FROM (
  SELECT due.*,row_number() OVER (PARTITION BY lane ORDER BY
   cohort_position * CASE WHEN recent THEN 3 ELSE 1 END * CASE WHEN root_kind='stock' THEN 19 ELSE 1 END,
   next_attempt_at,updated_at,root_kind,root_id) AS position
  FROM (
   SELECT eligible.*,row_number() OVER (PARTITION BY lane,root_kind,recent
    ORDER BY next_attempt_at,updated_at,root_id) AS cohort_position
   FROM (
    SELECT q.root_kind,q.root_id,q.root_number,q.requested_version,q.last_error,q.next_attempt_at,q.updated_at,
     snapshot.source_id IS NULL AS missing_snapshot,
     CASE WHEN snapshot.source_id IS NULL THEN 0
      WHEN snapshot.display ? 'relationVersion' OR q.updated_at>=now()-interval '24 hours' THEN 1
      ELSE 2 END AS lane,
     q.requested_version>0 AND q.attempts=0 AND q.updated_at>=now()-interval '24 hours' AS recent
    ${liveTasks} ${snapshots}
    WHERE q.next_attempt_at<=now() AND ${pending} AND ($3::text IS NULL OR root_number=$3)
     AND ($4::text[] IS NULL OR root_number=ANY($4::text[]))
   ) eligible
  ) due
 ) ranked ORDER BY lane=2,position*CASE WHEN lane=1 THEN 4 ELSE 1 END,lane LIMIT $2`,[batchId,limit,number,numbers])
}

export function relationRefreshOptions(config){
 const level=config.WORKBENCH_RELATION_LEVEL??'ENTRY'
 if(!['BILL','ENTRY'].includes(level))throw Error('relation_level_invalid')
 return {level,limit:Math.max(1,Math.min(2000,Math.trunc(Number(config.WORKBENCH_RELATION_REFRESH_LIMIT)||defaultLimit)))}
}
export async function seedRelationCompensation(db,batchId){
 // Only write missing or inconsistent tasks. A failed attempt keeps its existing retry deadline.
 await db.query(`INSERT INTO hz_fop_relation_refresh AS target(batch_id,root_kind,root_id,root_number,requested_version,published_version)
 SELECT r.*,0,-1 FROM (${roots}) r
 LEFT JOIN hz_fop_relation_refresh q USING(batch_id,root_kind,root_id)
 LEFT JOIN hz_fop_collected_entities snapshot ON snapshot.batch_id=r.batch_id AND snapshot.entity_type='api_bill_relations'
  AND snapshot.source_id=r.root_kind||':'||r.root_id
 WHERE q.root_number IS DISTINCT FROM r.root_number OR
  (q.requested_version=q.published_version AND q.last_error IS NULL AND
   (snapshot.source_id IS NULL OR snapshot.captured_at IS DISTINCT FROM q.checked_at
    OR (snapshot.display ? 'relationVersion' AND snapshot.display->'relationVersion' IS DISTINCT FROM to_jsonb(q.published_version::text))
    OR (q.checked_at<=now()-interval '24 hours' AND NOT (snapshot.display ? 'relationVersion'))))
 ON CONFLICT(batch_id,root_kind,root_id) DO UPDATE SET root_number=excluded.root_number,
  requested_version=target.requested_version+1,attempts=0,last_error=null,next_attempt_at=now(),
  updated_at=CASE WHEN target.root_number<>excluded.root_number THEN now() ELSE target.updated_at END
 WHERE target.root_number<>excluded.root_number OR target.requested_version=target.published_version`,[batchId])
}
export async function refreshRelations({db,batchId,query,normalize,level='BILL',limit=defaultLimit,deadlineMs=Infinity,enabled=()=>true,number=null,numbers=null,onPublished,now=()=>new Date()}){
 if(!['BILL','ENTRY'].includes(level))throw Error('relation_level_invalid')
 const [health]=await db.query("SELECT metadata->'relationRefreshCircuit' AS circuit FROM hz_fop_collected_batches WHERE id=$1",[batchId])
 // Only endpoint-specific failures from the retired route can be ignored.
 const prior=health?.circuit
 const circuit=prior?.endpoint!==relationEndpoint&&relationEndpointFailure(prior?.error)?null:prior
 const pendingCount=async()=>{
  const [row]=await db.query(`SELECT count(*)::int count,count(*) FILTER (WHERE snapshot.source_id IS NULL)::int missing
   ${liveTasks} ${snapshots} WHERE ${pending}`,[batchId])
  return {pending:row?.count??0,pendingMissing:row?.missing??0}
 }
 const report={requested:0,requests:0,published:0,missingPublished:0,refreshedPublished:0,incomplete:0,failed:0,superseded:0,entryPublished:0,quantityPartial:0,billPublished:0}
 if(Date.parse(circuit?.nextAttemptAt)>now().getTime())return {...report,status:'backoff',blockedReason:circuit.error,nextAttemptAt:circuit.nextAttemptAt,...await pendingCount()}
 let consecutive=0,previousError,healthy=false,circuitCleared=!prior
 const openCircuit=async(code)=>{
  const failures=healthy?1:Math.min(20,(Number(circuit?.failures)||0)+1)
  const delay=relationEndpointFailure(code)?86400000:Math.min(120,30*2**Math.min(failures-1,2))*60000
  const state={endpoint:relationEndpoint,error:code,failures,checkedAt:now().toISOString(),nextAttemptAt:new Date(now().getTime()+delay).toISOString()}
  await db.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{relationRefreshCircuit}',$2::jsonb) WHERE id=$1",[batchId,JSON.stringify(state)])
  return state
 }
 const tasks=await selectRelationTasks(db,batchId,limit,number,numbers)
 const retry=async(task,code)=>{
  report.failed++
  await db.query(`UPDATE hz_fop_relation_refresh SET attempts=attempts+1,updated_at=now(),last_error=$4,next_attempt_at=now()+make_interval(mins=>LEAST(120,30*power(2,LEAST(attempts,2))::int)) WHERE batch_id=$1 AND root_kind=$2 AND root_id=$3 AND requested_version=$5 AND root_number=$6`,[batchId,task.root_kind,task.root_id,String(code).slice(0,150),task.requested_version,task.root_number])
 }
 // Retry oversized ENTRY responses as documents only after the normal backoff.
 // Never issue a second request for the same order in this round.
 const batches=[]
 const grouped=new Map()
 for(const task of tasks){
  const batchLevel=task.last_error==='response-too-large'?'BILL':level
  let batch=grouped.get(batchLevel)
  if(!batch||batch.length===relationBatchSize){
   batch=[]
   grouped.set(batchLevel,batch)
   batches.push([batchLevel,batch])
  }
  batch.push(task)
 }
 for(const [batchLevel,batch] of batches){
  if(now().getTime()>=deadlineMs){
   Object.assign(report,{status:'deferred',blockedReason:'relation_time_budget'})
   break
  }
  if(!enabled()){
   Object.assign(report,{status:'deferred',blockedReason:'fop_queries_paused'})
   break
  }
  const group=[]
  for(const task of batch){
   if(validRelationNumber(task.root_number))group.push(task)
   else await retry(task,'relation_number_invalid')
  }
  if(!group.length)continue
  const parameters=relationQueryParameters(group,batchLevel)
  let details,requestId
  report.requested+=group.length
  report.requests++
  try{
   const result=await query(parameters)
   requestId=result.report.requestId
   if(requestId)report.lastRequest=result.report
   if(!result.report.success)throw Error(result.report.errorCategory??'relation_query_failed')
   details=indexRelationDetails(result.data??JSON.parse(result.raw).data,parameters.billNos)
  }catch(error){
   if(requestId)report.lastFailedRequestId=requestId
   for(const task of group)await retry(task,error.message)
   if(fatalRelationRead(error.message))throw Object.assign(error,{relationReport:{...report,...await pendingCount()}})
   const code=relationFailureCode(error.message)
   consecutive=code===previousError?consecutive+1:1
   previousError=code
   if(relationEndpointFailure(code)||consecutive>=3&&['business-error','timeout','network-error','http-error','invalid-json','invalid-response','response-too-large'].includes(code)){
    const state=await openCircuit(code)
    Object.assign(report,{status:'deferred',blockedReason:code,nextAttemptAt:state.nextAttemptAt})
    break
   }
   continue
  }
  consecutive=0
  previousError=undefined
  for(const task of group){
   const at=now().toISOString()
   let raw,graph
   try{
    raw=relationDocument(details.get(task.root_number),task.root_number,task.root_kind,batchLevel)
    graph=normalize(raw,{id:task.root_id,number:task.root_number,kind:task.root_kind},at)
    if(!graph.complete){
     report.incomplete++
     const issue=Array.isArray(raw.issues)&&raw.issues.find(i=>['BILL_UNAVAILABLE','USAGE_RECORD_INVALID'].includes(i?.code))
     throw Error(issue?'relation_response_incomplete:'+issue.code:'relation_response_incomplete')
    }
   }catch(error){
    if(requestId)report.lastFailedRequestId=requestId
    await retry(task,error.message)
    continue
   }
   healthy=true
   if(!circuitCleared){
    await db.query("UPDATE hz_fop_collected_batches SET metadata=metadata-'relationRefreshCircuit' WHERE id=$1 AND metadata ? 'relationRefreshCircuit'",[batchId])
    circuitCleared=true
   }
   if(await publishRelation(db,batchId,task,raw,at)){
    report.published++
    if(task.missing_snapshot)report.missingPublished++
    else report.refreshedPublished++
    if(batchLevel==='ENTRY'){
     report.entryPublished++
     if(graph.quantityComplete!==true)report.quantityPartial++
    }else report.billPublished++
    onPublished?.(graph,task)
   }else report.superseded++
  }
 }
 return {...report,...await pendingCount()}
}

async function publishRelation(db,batchId,task,raw,at){
 return db.transaction(async q=>{
 const [current]=await q.query('SELECT * FROM hz_fop_relation_refresh WHERE batch_id=$1 AND root_kind=$2 AND root_id=$3 FOR UPDATE',[batchId,task.root_kind,task.root_id])
 if(!current||current.root_number!==task.root_number||String(current.requested_version)!==String(task.requested_version))return false
 const [batch]=await q.query("SELECT id FROM hz_fop_collected_batches WHERE id=$1 AND state='active'",[batchId]);if(!batch)return false
 // Existing hz_mark_relation_source triggers look up downstream changes via orderNo.
 // The publication trigger ignores captured_at alone. Include the verification time in display.
 // Store the validated billNo under that local alias as well, without changing the API response.
 const snapshot={...raw,orderNo:raw.billNo}
 await q.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,search_text,display,raw,captured_at) VALUES($1,'api_bill_relations',$2,'',jsonb_build_object('relationVersion',$5::text,'relationCheckedAt',$6::text),$3,$4)
 ON CONFLICT(batch_id,entity_type,source_id) DO UPDATE SET raw=excluded.raw,display=excluded.display,captured_at=excluded.captured_at`,[batchId,task.root_kind+':'+task.root_id,JSON.stringify(snapshot),at,String(task.requested_version),at])
 await q.query(`UPDATE hz_fop_relation_refresh SET published_version=requested_version,checked_at=$4,attempts=0,last_error=null,next_attempt_at=$4 WHERE batch_id=$1 AND root_kind=$2 AND root_id=$3`,[batchId,task.root_kind,task.root_id,at]);return true
 })
}

export function relationQueryParameters(tasks,level='BILL'){
 const billNos=[...new Set(tasks.map(task=>task.root_number))]
 return {operation:tasks.every(t=>t.root_kind==='stock')?'stock-relations':'bill-relations',billNos,level,saveResponse:true}
}

export const fatalRelationRead=code=>['timestamp_source_unauthorized','timestamp_source_forbidden','timestamp_source_rate_limited','timestamp_source_unavailable','fop_queries_paused'].some(k=>String(code).includes(k))

const relationEndpointFailure=code=>['api-not-subscribed','configuration-error','invalid-request','invalid-origin','redirect-error'].includes(code)
const relationFailureCode=code=>['api-not-subscribed','configuration-error','invalid-request','invalid-origin','redirect-error','business-error','timeout','network-error','http-error','invalid-json','invalid-response','response-too-large','relation_response_incomplete'].includes(code)?code:'relation_query_failed'
