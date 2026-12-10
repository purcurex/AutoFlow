import type {EntityManager,QueryRunner} from 'typeorm'
type Reader=Pick<EntityManager|QueryRunner,'query'>
/** No migration yet: preserve the uncached query path instead of blocking local workbenches. */
export async function localQueryRevision(q:Reader,key:string):Promise<string|undefined>{
 const [schema]=await q.query("SELECT to_regclass('public.hz_local_query_revisions') IS NOT NULL AS available")
 if(!schema?.available)return undefined
 if(key.startsWith('chain:')){
  const [scope]=await q.query("SELECT to_regclass('hz_fop_collected_orders')=to_regclass('public.hz_fop_collected_orders') AS tracked")
  if(!scope?.tracked)return undefined
 }
 const rows=await q.query('SELECT key,generation,revision::text FROM public.hz_local_query_revisions WHERE key=ANY($1::text[]) ORDER BY key',[[key,...(key.startsWith('chain:')?['chain-reset']:[])]])
 if(!rows.length)return undefined
 return JSON.stringify(rows)
}
