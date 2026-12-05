// Explicit, bounded catalogue enrichment. Does not change FOP or start background queries.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {createRequire} from 'node:module'
import {readSyncConfig} from './workbench-sync-runtime.mjs'
import {getToken} from './fop-openapi-smoke.mjs'
import {budgetedFetch} from './fop-budgeted-fetch.mjs'
const file=process.argv[2];if(!file)throw Error('configuration_file_required')
const c=readSyncConfig({env:parseEnv(readFileSync(file,'utf8'))});c.NODE_ENV='production';c.WORKBENCH_TIMESTAMP_ENVIRONMENT='production'
const {Client}=createRequire(import.meta.url)('pg')
const db=new Client({host:c.DB_HOST,port:+c.DB_PORT,user:c.DB_USERNAME,password:c.DB_PASSWORD,database:c.DB_DATABASE});await db.connect()
try {
 const batches=(await db.query("SELECT id,tenant_id,company_id FROM hz_fop_collected_batches WHERE state='active'")).rows
 if(batches.length!==1||batches[0].tenant_id!==c.FOP_REPLICA_TENANT_ID||batches[0].company_id!==c.FOP_REPLICA_COMPANY_ID)throw Error('active_source_scope_mismatch')
 const batch=batches[0], products=(await db.query(`WITH docs AS (
 SELECT raw FROM hz_fop_collected_orders WHERE batch_id=$1
 UNION ALL SELECT raw FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='stock_order'
 ), refs AS (SELECT DISTINCT coalesce(e->'hzkj_local_sku'->>'id',e->>'hzkj_local_sku_id') id,
 coalesce(e->'hzkj_local_sku'->>'number',e->>'hzkj_local_sku_number') sku
 FROM docs CROSS JOIN LATERAL jsonb_array_elements(coalesce(raw->'hzkj_orders_billentry','[]')) e),
 valid AS (SELECT id,min(sku) sku FROM refs WHERE id ~ '^[1-9][0-9]*$' AND nullif(sku,'') IS NOT NULL GROUP BY id HAVING count(DISTINCT sku)=1),
 candidates AS (SELECT source_id,raw FROM hz_fop_collected_entities WHERE batch_id=$1 AND entity_type='product' AND NOT(raw ? 'hzkj_name')
 UNION ALL SELECT v.id,jsonb_build_object('id',v.id,'number',v.sku) FROM valid v WHERE NOT EXISTS(
 SELECT 1 FROM hz_fop_collected_entities p WHERE p.batch_id=$1 AND p.entity_type='product' AND p.source_id=v.id))
 SELECT * FROM candidates ORDER BY source_id`,[batch.id])).rows
 const path='.runtime/sku-english-'+Date.now();mkdirSync(path,{recursive:true,mode:0o700});writeFileSync(path+'/before.json',JSON.stringify({batch,products}),{mode:0o600})
 const token=products.length?await getToken(c):null, fetch=budgetedFetch(c),capturedAt=new Date().toISOString();let updated=0,empty=0,missing=0
 for(let offset=0;offset<products.length;offset+=100){
  const chunk=products.slice(offset,offset+100),expected=new Map(chunk.map(p=>[p.source_id,p.raw.number])),seen=new Set(),captured=[]
  for(let pageNo=1;pageNo<=100;pageNo++){
   const response=await fetch(c.FOP_OPENAPI_BASE_URL+'/kapi/v2/hzkj/hzkj_commodity/hzkj_sku_record/queryWorkbenchSkuMaterial',{method:'POST',headers:{'Content-Type':'application/json',accessToken:token,'x-acgw-identity':c.FOP_OPENAPI_IDENTITY},body:JSON.stringify({data:{id:[...expected.keys()]},pageNo,pageSize:100}),signal:AbortSignal.timeout(60000)})
   const j=await response.json();if(!response.ok||j.status!==true||!Array.isArray(j.data?.rows))throw Error('sku_query_failed_'+response.status)
   writeFileSync(path+`/page-${offset}-${pageNo}.json`,JSON.stringify(j),{mode:0o600})
   for(const row of j.data.rows){if(!expected.has(row.id)||expected.get(row.id)!==row.number||seen.has(row.id)||String(row.hzkj_org_id)!==batch.company_id)throw Error('sku_identity_or_scope_mismatch');seen.add(row.id);if(Object.hasOwn(row,'hzkj_name')&&(row.hzkj_name===null||typeof row.hzkj_name==='string'))captured.push(row)}
   if(j.data.lastPage===true && Number.isInteger(j.data.totalCount) && seen.size!==j.data.totalCount)throw Error('sku_page_count_mismatch')
   if(j.data.lastPage===true||seen.size===j.data.totalCount)break
   if(!j.data.rows.length||pageNo===100)throw Error('sku_pagination_incomplete')
  }
  await db.query('BEGIN')
  const active=(await db.query("SELECT id FROM hz_fop_collected_batches WHERE state='active' FOR SHARE")).rows
  if(active.length!==1||active[0].id!==batch.id)throw Error('active_batch_changed')
  for(const row of captured){const patch={id:row.id,number:row.number,name:row.name,hzkj_name:row.hzkj_name,englishNameCapture:{capturedAt,operation:'queryWorkbenchSkuMaterial',sourceId:row.id,companyId:batch.company_id}};await db.query(`INSERT INTO hz_fop_collected_entities(batch_id,entity_type,source_id,display,raw,search_text,captured_at)
 VALUES($1,'product',$2,'{}'::jsonb,$4::jsonb,lower($3),now())
 ON CONFLICT(batch_id,entity_type,source_id) DO UPDATE SET raw=hz_fop_collected_entities.raw||(EXCLUDED.raw-'id'-'number'-'name')
 WHERE hz_fop_collected_entities.raw->>'number'=$3`,[batch.id,row.id,row.number,JSON.stringify(patch)]);updated++;if(!row.hzkj_name?.trim())empty++}
  await db.query('COMMIT');missing+=chunk.length-captured.length;console.log(JSON.stringify({processed:Math.min(offset+100,products.length),total:products.length,updated,empty,missing}))
 }
 writeFileSync(path+'/report.json',JSON.stringify({batchId:batch.id,capturedAt,updated,empty,missing},null,2));console.log(path)
} catch(e){await db.query('ROLLBACK');console.error(e.message);process.exitCode=1}finally{await db.end()}
