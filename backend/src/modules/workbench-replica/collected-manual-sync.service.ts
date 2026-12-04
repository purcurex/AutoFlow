import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { CollectedWorkbenchService } from './collected-workbench.service'
import { manualReplicaSyncAt } from './replica-schedule'
import { expireManualQueue, syncOverrun } from './manual-sync-policy'
type Row=Record<string,any>
/** All authorized workbench users share company-wide read-only collection. */
@Injectable()
export class CollectedManualSyncService {
 constructor(private readonly db:DataSource,private readonly config:ConfigService,private readonly collected:CollectedWorkbenchService){}
 private enabled(){return this.config.get('FOP_QUERIES_PAUSED')==='false'&&this.config.get('WORKBENCH_READ_MODE')==='local'&&this.config.get('WORKBENCH_MOCK_ENABLED')!=='true'&&['WORKBENCH_COLLECTED_ENABLED','WORKBENCH_AUTOMATIC_CALLS_ENABLED','WORKBENCH_SYNC_ENABLED','WORKBENCH_TIMESTAMP_SYNC_ENABLED'].every(k=>this.config.get(k)==='true')}
 private view(row:Row,admin=false){const r=row.result??{};return{id:row.id,state:row.state,createdAt:row.created_at,startedAt:row.started_at,finishedAt:row.finished_at,scheduledAt:row.not_before,cancellationReason:row.state==='cancelled'?r.cancellationReason:undefined,
  entities:admin?(r.entities??[]).map((e:Row)=>({entityCode:e.entityCode,status:e.status,rows:e.rows??0,changed:e.changed??0,errorCode:e.errorCode??null})):[],
  ...(admin?{errorCode:r.errorCode??null,requests:r.network?.requests??0,publicationPending:r.publicationPending===true,pendingProjection:r.publication?.remaining??0}:{})}}
 private async present(row:Row,admin=false,schedule?:Row){
  const result=this.view(row,admin)
  if(row.state!=='cancelled')return result
  if(!schedule){const [batch]=await this.db.query("SELECT metadata FROM hz_fop_collected_batches WHERE id=$1 AND state='active'",[row.batch_id]);schedule=batch?.metadata?.timestampSchedule??{}}
  const current=schedule??{}
  const sharedState=!this.enabled()?'unavailable':current.lastStatus==='running'?'running':current.lastStatus==='failed'?'failed':
   current.lastStatus==='succeeded'&&!current.publicationResumed&&Date.parse(current.lastFinishedAt)>=new Date(row.finished_at??row.created_at).getTime()?'completed':'waiting'
  return{...result,sharedState}
 }
 async status(userId:string){
  const access=await this.collected.syncAccess(userId)
  const [job]=await this.db.query(`SELECT j.* FROM hz_fop_manual_sync_subscriptions s JOIN hz_fop_manual_sync_requests j ON j.id=s.job_id WHERE s.batch_id=$1 AND s.actor_id=$2 ORDER BY s.created_at DESC LIMIT 1`,[access.batchId,userId])
  return{allowed:true,enabled:this.enabled(),job:job?await this.present(job,access.admin):null}
 }
 async request(userId:string,requestKey:string){
  const access=await this.collected.syncAccess(userId)
  if(!this.enabled())throw new ServiceUnavailableException({code:'workbench_manual_sync_disabled'})
  return this.db.transaction(async m=>{
   await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`manual-sync:${access.batchId}`])
   const [batch]=await m.query("SELECT id,metadata FROM hz_fop_collected_batches WHERE id=$1 AND state='active'",[access.batchId])
   if(!batch)throw new ServiceUnavailableException({code:'workbench_replica_not_initialized'})
   const now=new Date(),schedule=batch.metadata?.timestampSchedule??{},overrun=syncOverrun(schedule,now)
   await expireManualQueue(m,access.batchId,now,overrun?schedule.lastAttemptAt:undefined)
   const [prior]=await m.query('SELECT j.* FROM hz_fop_manual_sync_subscriptions s JOIN hz_fop_manual_sync_requests j ON j.id=s.job_id WHERE s.batch_id=$1 AND s.actor_id=$2 AND s.request_key=$3',[access.batchId,userId,requestKey])
   if(prior)return this.present(prior,access.admin,schedule)
   if(overrun){
    // New clicks during a long cycle receive a terminal receipt, never a successor queue slot.
    let [cancelled]=await m.query("SELECT * FROM hz_fop_manual_sync_requests WHERE batch_id=$1 AND state='cancelled' AND result->>'runStartedAt'=$2 ORDER BY finished_at DESC LIMIT 1",[access.batchId,schedule.lastAttemptAt])
    if(!cancelled){[cancelled]=await m.query("INSERT INTO hz_fop_manual_sync_requests(id,batch_id,actor_id,request_key,state,finished_at,result) VALUES($1,$2,$3,$4,'cancelled',$5,$6::jsonb) RETURNING *",[randomUUID(),access.batchId,userId,requestKey,now,JSON.stringify({cancellationReason:'sync_overrun',runStartedAt:schedule.lastAttemptAt})])}
    await m.query('INSERT INTO hz_fop_manual_sync_subscriptions(batch_id,actor_id,request_key,job_id) VALUES($1,$2,$3,$4)',[access.batchId,userId,requestKey,cancelled.id])
    return this.present(cancelled,access.admin,schedule)
   }
   // Running work has a frozen cutoff. New clicks join the one pending successor.
   let [job]=await m.query("SELECT * FROM hz_fop_manual_sync_requests WHERE batch_id=$1 AND state='pending' LIMIT 1",[access.batchId])
   if(!job){[job]=await m.query('INSERT INTO hz_fop_manual_sync_requests(id,batch_id,actor_id,request_key,not_before) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),access.batchId,userId,requestKey,manualReplicaSyncAt(batch.metadata?.timestampSchedule??{},new Date())])}
   await m.query('INSERT INTO hz_fop_manual_sync_subscriptions(batch_id,actor_id,request_key,job_id) VALUES($1,$2,$3,$4)',[access.batchId,userId,requestKey,job.id])
   return this.present(job,access.admin)
  })
 }
 async job(userId:string,id:string){
  const access=await this.collected.syncAccess(userId)
  const [job]=await this.db.query(`SELECT j.* FROM hz_fop_manual_sync_requests j WHERE j.batch_id=$1 AND j.id=$2 AND ($3::boolean OR EXISTS(SELECT 1 FROM hz_fop_manual_sync_subscriptions s WHERE s.batch_id=j.batch_id AND s.actor_id=$4 AND s.job_id=j.id))`,[access.batchId,id,access.admin,userId])
  if(!job)throw new NotFoundException()
  return this.present(job,access.admin)
 }
}
