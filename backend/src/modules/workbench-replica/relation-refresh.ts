import type { EntityManager } from 'typeorm'
type Db = Pick<EntityManager, 'query'>
/** Reconcile changed targets against newly rebuilt paths; old roots were queued by source triggers. */
export async function enqueueChangedRelations(db:Db,batchId:string){
 await db.query(`DECLARE hz_changed_relation_roots NO SCROLL CURSOR FOR
 SELECT CASE WHEN root.entity_code='hzkj_stock_order_new' THEN 'stock' ELSE 'fulfillment' END AS kind,
   root.source_id,root.document_number
 FROM (SELECT DISTINCT p.order_document_id FROM hz_fop_relation_dirty_sources dirty
 JOIN hz_fop_collected_chains c ON c.batch_id=dirty.batch_id
 JOIN hz_fop_source_documents doc ON doc.dataset_id=c.dataset_id AND doc.entity_code=dirty.entity_code AND doc.source_id=dirty.source_id
 JOIN hz_fop_document_relations r ON r.dataset_id=doc.dataset_id AND (r.from_document_id=doc.id OR r.to_document_id=doc.id)
 JOIN hz_fop_order_relation_paths p ON p.dataset_id=doc.dataset_id AND p.relation_id=r.id WHERE dirty.batch_id=$1) roots
 JOIN hz_fop_source_documents root ON root.id=roots.order_document_id`,[batchId])
 for(;;){
  const roots:Array<{kind:string;source_id:string;document_number:string|null}>=await db.query('FETCH FORWARD 200 FROM hz_changed_relation_roots')
  if(roots.length)await db.query(`SELECT count(*) FROM (
   SELECT hz_enqueue_relation_root($1,r.kind,r.source_id,r.document_number)
   FROM jsonb_to_recordset($2::jsonb) r(kind text,source_id text,document_number text)
  ) queued`,[batchId,JSON.stringify(roots)])
  if(roots.length<200)break
 }
 await db.query('CLOSE hz_changed_relation_roots')
 const seen=new Set<string>()
 let cursor:[string,string]|null=null
 for(;;){
  const page:Array<{entity_type:string;source_id:string;raw:unknown}>=await db.query(`SELECT e.entity_type,e.source_id,e.raw
   FROM hz_fop_collected_entities e WHERE e.batch_id=$1 AND e.entity_type<>'api_bill_relations'
    AND ($2::text IS NULL OR (e.entity_type,e.source_id)>($2::text,$3::text))
    AND EXISTS(SELECT 1 FROM hz_fop_relation_dirty_sources d WHERE d.batch_id=e.batch_id AND d.source_id=e.source_id)
   ORDER BY e.entity_type,e.source_id LIMIT 200`,[batchId,cursor?.[0]??null,cursor?.[1]??null])
  if(!page.length)break
  const numbers:string[]=[]
  for(const row of page)for(const number of explicitRelationNumbers(row.raw)){
   if(seen.has(number))continue
   seen.add(number)
   numbers.push(number)
  }
  for(let start=0;start<numbers.length;start+=200){
   const group=numbers.slice(start,start+200)
   await db.query("SELECT hz_enqueue_relation_root($1,'fulfillment',source_id,order_number) FROM hz_fop_collected_orders WHERE batch_id=$1 AND order_number=ANY($2::text[])",[batchId,group])
   await db.query("SELECT hz_enqueue_relation_root($1,'stock',source_id,display->>'stockNumber') FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='stock_orders' AND display->>'stockNumber'=ANY($2::text[])",[batchId,group])
  }
  if(page.length<200)break
  const last=page[page.length-1]
  cursor=[last.entity_type,last.source_id]
 }
 await db.query('DELETE FROM hz_fop_relation_dirty_sources WHERE batch_id=$1',[batchId])
}
export function relationSnapshotCurrent(task:any,now=Date.now(),verifiedVersion?:string){
 if(!task?.checked_at||task.published_version==null||String(task.requested_version)!==String(task.published_version)||task.last_error)return false
 const age=now-new Date(task.checked_at).getTime()
 // Only snapshots with trigger-compatible root identity and a verified version survive a long sweep.
 return age>=0&&(verifiedVersion===undefined?age<86400000:verifiedVersion===String(task.published_version))
}

/** Whitelisted source-reference fields only; never infer an association from SKU or arbitrary text. */
export function explicitRelationNumbers(raw:any):string[]{
 const keys=new Set(['hzkj_salbillnumber','hzkj_srcbillnumber','hzkj_srcnumber','hzkj_src_order','hzkj_src_bill','hzkj_order_no','hzkj_entry_billno','hzkj_sale_order_billno']);const out=new Set<string>();
 const walk=(v:any,depth:number)=>{if(!v||typeof v!=='object'||depth>30)return;for(const [k,x]of Object.entries(v)){if(keys.has(k)&&typeof x==='string'&&x.trim())out.add(x.trim());else if(x&&typeof x==='object')walk(x,depth+1)}};walk(raw,0);return [...out]
}
