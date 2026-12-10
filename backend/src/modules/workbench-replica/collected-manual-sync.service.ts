import { Injectable, NotFoundException, ServiceUnavailableException, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { CollectedWorkbenchService } from './collected-workbench.service'
import { manualReplicaSyncAt } from './replica-schedule'
import { expireSyncStarts, hasSyncExecution, sharedSyncId, sharedSyncRow } from './manual-sync-policy'
import { TimestampSchedulerService } from './timestamp-scheduler.service'
type Row=Record<string,any>
/** All authorized workbench users share company-wide read-only collection. */
@Injectable()
export class CollectedManualSyncService {
 constructor(private readonly db:DataSource,private readonly config:ConfigService,private readonly collected:CollectedWorkbenchService,@Optional() private readonly scheduler?:TimestampSchedulerService){}
 private enabled(){return this.config.get('FOP_QUERIES_PAUSED')==='false'&&this.config.get('WORKBENCH_READ_MODE')==='local'&&this.config.get('WORKBENCH_MOCK_ENABLED')!=='true'&&['WORKBENCH_COLLECTED_ENABLED','WORKBENCH_AUTOMATIC_CALLS_ENABLED','WORKBENCH_SYNC_ENABLED','WORKBENCH_TIMESTAMP_SYNC_ENABLED'].every(k=>this.config.get(k)==='true')}
 private view(row:Row,admin=false){const r=row.result??{};return{id:row.id,state:row.state,createdAt:row.created_at,startedAt:row.started_at,finishedAt:row.finished_at,scheduledAt:row.not_before,cancellationReason:row.state==='cancelled'?r.cancellationReason:undefined,
  entities:admin?(r.entities??[]).map((e:Row)=>({entityCode:e.entityCode,status:e.status,rows:e.rows??0,changed:e.changed??0,errorCode:e.errorCode??null})):[],
  ...(admin?{errorCode:r.errorCode??null,requests:r.network?.requests??0,publicationPending:r.publicationPending===true,pendingProjection:r.publication?.remaining??0}:{})}}
 private async batch(batchId:string,q=this.db){
  const [batch]=await q.query("SELECT id,tenant_id,company_id,metadata FROM hz_fop_collected_batches WHERE id=$1 AND state='active'",[batchId])
  return batch
 }
 private async present(row:Row,admin=false,batch?:Row){
  batch??=await this.batch(row.batch_id)
  const schedule=batch?.metadata?.timestampSchedule??{}
  if(row.state==='running'){
   if(schedule.lastAttemptAt&&sharedSyncId(row.batch_id,schedule)===row.id&&schedule.lastStatus!=='running')return this.view(sharedSyncRow(row.batch_id,schedule),admin)
   if(!batch||sharedSyncId(row.batch_id,schedule)!==row.id||!await hasSyncExecution(this.db,batch))return this.view({...row,state:'failed',result:{errorCode:'timestamp_worker_interrupted'}},admin)
  }
  if(row.state==='pending'&&Date.now()-new Date(row.not_before).getTime()>=10*60_000)return this.view({...row,state:'failed',result:{errorCode:'timestamp_worker_start_timeout'}},admin)
  return this.view(row,admin)
 }
 async status(userId:string){
  const access=await this.collected.syncAccess(userId),batch=await this.batch(access.batchId)
  const schedule=batch?.metadata?.timestampSchedule??{}
  if(schedule.lastStatus==='running'&&await hasSyncExecution(this.db,batch))return{allowed:true,enabled:this.enabled(),job:this.view(sharedSyncRow(access.batchId,schedule),access.admin)}
  const [job]=await this.db.query(`SELECT j.* FROM hz_fop_manual_sync_subscriptions s JOIN hz_fop_manual_sync_requests j ON j.id=s.job_id WHERE s.batch_id=$1 AND s.actor_id=$2 ORDER BY s.created_at DESC LIMIT 1`,[access.batchId,userId])
  return{allowed:true,enabled:this.enabled(),job:job?await this.present(job,access.admin,batch):null}
 }
 async request(userId:string,requestKey:string){
  const access=await this.collected.syncAccess(userId)
  if(!this.enabled())throw new ServiceUnavailableException({code:'workbench_manual_sync_disabled'})
  const result=await this.db.transaction(async m=>{
   await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`manual-sync:${access.batchId}`])
   const batch=await this.batch(access.batchId,m as any)
   if(!batch)throw new ServiceUnavailableException({code:'workbench_replica_not_initialized'})
   const schedule=batch.metadata?.timestampSchedule??{}
   await expireSyncStarts(m,access.batchId,new Date())
   const [prior]=await m.query('SELECT j.* FROM hz_fop_manual_sync_subscriptions s JOIN hz_fop_manual_sync_requests j ON j.id=s.job_id WHERE s.batch_id=$1 AND s.actor_id=$2 AND s.request_key=$3',[access.batchId,userId,requestKey])
   if(prior)return this.view(prior,access.admin)
   let job:Row
   if(schedule.lastStatus==='running'&&await hasSyncExecution(m,batch)){
    // Materialize a receipt for an automatic cycle only when a user joins it.
    const current=sharedSyncRow(access.batchId,schedule)
    await m.query("UPDATE hz_fop_manual_sync_requests SET state='failed',finished_at=now(),result=result||'{\"errorCode\":\"timestamp_worker_interrupted\"}'::jsonb WHERE batch_id=$1 AND state='running' AND id<>$2",[access.batchId,current.id])
    await m.query(`INSERT INTO hz_fop_manual_sync_requests(id,batch_id,actor_id,request_key,state,started_at,result)
     VALUES($1,$2,$3,$4,'running',$5,$6::jsonb) ON CONFLICT(id) DO NOTHING`,[current.id,access.batchId,userId,requestKey,current.started_at,JSON.stringify(schedule)])
    // Retire old-version successor requests, preserving every subscriber on this cycle.
    await m.query("UPDATE hz_fop_manual_sync_subscriptions SET job_id=$2 WHERE job_id IN (SELECT id FROM hz_fop_manual_sync_requests WHERE batch_id=$1 AND state='pending')",[access.batchId,current.id])
    await m.query("UPDATE hz_fop_manual_sync_requests SET state='cancelled',finished_at=now(),result=result||'{\"cancellationReason\":\"merged_into_running\"}'::jsonb WHERE batch_id=$1 AND state='pending'",[access.batchId])
    job=current
   }else{
    await m.query("UPDATE hz_fop_manual_sync_requests SET state='failed',finished_at=now(),result=result||'{\"errorCode\":\"timestamp_worker_interrupted\"}'::jsonb WHERE batch_id=$1 AND state='running'",[access.batchId])
    const [existing]=await m.query("SELECT * FROM hz_fop_manual_sync_requests WHERE batch_id=$1 AND state='pending' LIMIT 1",[access.batchId])
    if(existing){
     await m.query('UPDATE hz_fop_manual_sync_requests SET not_before=now() WHERE id=$1',[existing.id])
     job={...existing,not_before:new Date()}
    }else{
     ;[job]=await m.query('INSERT INTO hz_fop_manual_sync_requests(id,batch_id,actor_id,request_key,not_before) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),access.batchId,userId,requestKey,manualReplicaSyncAt(schedule,new Date())])
    }
   }
   await m.query('INSERT INTO hz_fop_manual_sync_subscriptions(batch_id,actor_id,request_key,job_id) VALUES($1,$2,$3,$4)',[access.batchId,userId,requestKey,job.id])
   return this.view(job,access.admin)
  })
  if(result.state==='pending')this.scheduler?.wake()
  return result
 }
 async job(userId:string,id:string){
  const access=await this.collected.syncAccess(userId),batch=await this.batch(access.batchId)
  const schedule=batch?.metadata?.timestampSchedule??{}
  if(schedule.lastAttemptAt&&sharedSyncId(access.batchId,schedule)===id)return this.present(sharedSyncRow(access.batchId,schedule),access.admin,batch)
  const [job]=await this.db.query(`SELECT j.* FROM hz_fop_manual_sync_requests j WHERE j.batch_id=$1 AND j.id=$2 AND ($3::boolean OR EXISTS(SELECT 1 FROM hz_fop_manual_sync_subscriptions s WHERE s.batch_id=j.batch_id AND s.actor_id=$4 AND s.job_id=j.id))`,[access.batchId,id,access.admin,userId])
  if(!job)throw new NotFoundException()
  return this.present(job,access.admin,batch)
 }
}
