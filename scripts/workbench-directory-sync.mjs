import {syncScope,syncRuntimeRequire} from './workbench-sync-runtime.mjs'
/** Called inside the existing company scheduler lock. No per-user timers or tokens. */
export async function syncFopDirectory({config,db,provider}) {
 if(config.FOP_KINGDEE_SHARED_PROXY!=='true')return {operation:'directory',status:'disabled'}
 const scope=syncScope(config),rt=syncRuntimeRequire(config)
 const {FopDirectoryStore}=rt('fop-data/fop-directory.store')
 const snapshot=await provider.captureDirectory()
 await new FopDirectoryStore(db,scope).publish(snapshot)
 return {operation:'directory',status:'succeeded',employees:snapshot.employees.length,organizations:snapshot.organizations.length,checkedAt:snapshot.checkedAt,proxyEmployeeNumber:'ID-000005'}
}

export async function runScheduledDirectory({config,db,batchId,provider,getSourceBlock=()=>null,now=Date.now,sync=syncFopDirectory}) {
 if(config.FOP_KINGDEE_SHARED_PROXY!=='true')return {operation:'directory',status:'disabled'}
 const [batch]=await db.query('SELECT metadata FROM hz_fop_collected_batches WHERE id=$1',[batchId])
 const prior=batch?.metadata?.directorySchedule??{}
 if(Date.parse(prior.nextAttemptAt)>now())return {...prior,operation:'directory',status:'backoff'}
 const save=result=>db.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{directorySchedule}',$2::jsonb) WHERE id=$1",[batchId,JSON.stringify(result)])
 let result
 try{result=await sync({config,db,provider})}
 catch(error){
  const failures=Math.min(4,(prior.failures||0)+1),block=getSourceBlock()
  result={operation:'directory',status:'failed',error:'directory_sync_failed',failures,
   nextAttemptAt:new Date(Math.max(block?.until??0,now()+Math.min(120,30*2**(failures-1))*60000)).toISOString()}
  await save(result)
  if(block)throw error
  return result
 }
 await save(result)
 return result
}
