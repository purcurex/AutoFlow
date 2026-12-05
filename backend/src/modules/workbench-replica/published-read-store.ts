import { localReadVersion } from './local-read-version'
import type { DataSource, EntityManager, QueryRunner } from 'typeorm'

export const PUBLISHED_READ_SCHEMA='hz_workbench_read'
// Business facts only. Accounts, grants, employee bindings and sync controls remain live in public.
export const PUBLISHED_READ_TABLES=[
 'hz_fop_collected_batches','hz_fop_collected_orders','hz_fop_collected_entities',
 'hz_fop_collected_analytics_facts','hz_fop_collected_customer_registrations',
 'hz_fop_collected_stock_consumptions','hz_fop_collected_chains','hz_fop_exception_versions',
 'hz_fop_source_documents','hz_fop_source_lines','hz_fop_document_relations',
 'hz_fop_order_relation_paths','hz_fop_fulfillment_orders','hz_fop_stock_orders',
] as const
const ident=(value:string)=>'"'+value.replace(/"/g,'""')+'"'
type Reader=Pick<EntityManager,'query'>

/** Must run inside a short local transaction; never hold it while calling FOP. */
export async function publishReadTransaction(q:Reader,batchId:string,reason:'cycle_complete'|'upgrade_baseline'='cycle_complete'){
 await q.query("SET LOCAL lock_timeout='3s'")
 await q.query("SET LOCAL statement_timeout='120s'")
 await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`published-read:${batchId}`])
 const [batch]=await q.query("SELECT * FROM public.hz_fop_collected_batches WHERE id=$1 AND state='active' FOR UPDATE",[batchId])
 if(!batch)throw Error('read_publication_batch_unavailable')
 if(batch.metadata?.timestampOwnershipPending||batch.metadata?.catalogPartialPublication)throw Error('read_publication_projection_pending')
 if(reason==='upgrade_baseline'&&(batch.metadata?.timestampSchedule?.publicationPending||['running','failed'].includes(batch.metadata?.timestampSchedule?.lastStatus)))throw Error('read_publication_baseline_requires_completed_capture')
 await q.query("UPDATE hz_workbench_read.hz_fop_collected_batches SET state='superseded' WHERE workspace_owner_id=$1 AND tenant_id=$2 AND company_id=$3 AND state='active' AND id<>$4",[batch.workspace_owner_id,batch.tenant_id,batch.company_id,batchId])
 const [prior]=await q.query('SELECT revision FROM hz_workbench_read.publications WHERE batch_id=$1',[batchId])
 let revision=Number(prior?.revision??0)+1
 const [previous]=await q.query('SELECT * FROM hz_workbench_read.hz_fop_collected_batches WHERE id=$1',[batchId])
 const datasets=(await q.query('SELECT dataset_id FROM public.hz_fop_collected_chains WHERE batch_id=$1 UNION SELECT dataset_id FROM hz_workbench_read.hz_fop_collected_chains WHERE batch_id=$1',[batchId])).map((r:any)=>r.dataset_id)
 let changed=0,businessChanged=0
 for(const table of PUBLISHED_READ_TABLES){
  const columns: {name:string;key:boolean;type:string}[]=await q.query(`SELECT a.attname name,a.atttypid::text||':'||a.atttypmod::text type,EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=a.attrelid AND i.indisprimary AND a.attnum=ANY(i.indkey)) key FROM pg_attribute a WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,[`public.${table}`])
  const published=await q.query('SELECT attname name,atttypid::text||\':\'||atttypmod::text type FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum',[`${PUBLISHED_READ_SCHEMA}.${table}`])
  if(JSON.stringify(columns.map(({name,type})=>({name,type})))!==JSON.stringify(published))throw Error('read_publication_schema_mismatch_'+table)
  const keys=columns.filter(c=>c.key).map(c=>c.name)
  if(!keys.length)throw Error('read_publication_key_missing_'+table)
  const names=columns.map(c=>c.name),list=names.map(ident).join(','),target=`${PUBLISHED_READ_SCHEMA}.${table}`
  const where=(alias:string)=>table==='hz_fop_collected_batches'?`${alias}.id=$1`:names.includes('batch_id')?`${alias}.batch_id=$1`:names.includes('dataset_id')?`${alias}.dataset_id=ANY($2::uuid[])`:
   `${alias}.document_id IN (SELECT id FROM public.hz_fop_source_documents WHERE dataset_id=ANY($2::uuid[]) UNION SELECT id FROM hz_workbench_read.hz_fop_source_documents WHERE dataset_id=ANY($2::uuid[]))`
  const scope=where('s'),params=scope.includes('$2')?[batchId,datasets]:[batchId]
  // Bind $1 even in dataset-only queries; PostgreSQL must know its otherwise unused type.
  const guarded=`(${scope}) AND $1::uuid IS NOT NULL`
  const updates=names.filter(n=>!keys.includes(n)).map(n=>`${ident(n)}=EXCLUDED.${ident(n)}`).join(',')
  const inserted=await q.query(`INSERT INTO ${target} AS t (${list}) SELECT ${names.map(n=>'s.'+ident(n)).join(',')} FROM public.${table} s WHERE ${guarded}
   ON CONFLICT (${keys.map(ident).join(',')}) DO UPDATE SET ${updates} WHERE t IS DISTINCT FROM EXCLUDED RETURNING 1`,params)
  changed+=inserted.length
  if(table!=='hz_fop_collected_batches')businessChanged+=inserted.length
  const deleted=await q.query(`DELETE FROM ${target} s WHERE ${guarded} AND NOT EXISTS(SELECT 1 FROM public.${table} current WHERE ${keys.map(n=>`current.${ident(n)}=s.${ident(n)}`).join(' AND ')}) RETURNING 1`,params)
  const deletedCount=Array.isArray(deleted[0])?Number(deleted[1]):deleted.length
  changed+=deletedCount;businessChanged+=deletedCount
  if(!prior)await q.query(`ANALYZE ${target}`)
 }
 // Scheduler-only changes do not force client reloads. Source timestamps and display metadata still count.
 const sourceVersion=(value:any)=>localReadVersion({...value,metadata:{...value.metadata,readPublication:undefined}})
 if(prior&&previous&&!businessChanged&&sourceVersion(previous)===sourceVersion(batch)){
  revision=Number(prior.revision)
  await q.query("UPDATE hz_workbench_read.hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{readPublication}',$2::jsonb) WHERE id=$1",[batchId,JSON.stringify(previous.metadata.readPublication)])
  return {revision,changed:0}
 }
 // The source graph signature excludes this presentation-only marker.
 await q.query(`UPDATE hz_workbench_read.hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{readPublication}',jsonb_build_object('revision',$2::bigint,'publishedAt',clock_timestamp(),'reason',$3::text)) WHERE id=$1`,[batchId,revision,reason])
 await q.query(`INSERT INTO hz_workbench_read.publications(batch_id,revision,published_at,reason) VALUES($1,$2,clock_timestamp(),$3)
  ON CONFLICT(batch_id) DO UPDATE SET revision=EXCLUDED.revision,published_at=EXCLUDED.published_at,reason=EXCLUDED.reason`,[batchId,revision,reason])
 return {revision,changed}
}
export async function publishReadSnapshot(db:DataSource,batchId:string){
 return db.transaction('REPEATABLE READ',q=>publishReadTransaction(q,batchId))
}
export async function usePublishedReads(q:Pick<QueryRunner,'query'>){
 // Explicit registry reference fails closed before any query if the migration is missing.
 await q.query('SELECT batch_id FROM hz_workbench_read.publications LIMIT 0')
 await q.query('SET LOCAL search_path = hz_workbench_read, public')
}
