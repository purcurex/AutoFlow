import { createHash } from 'crypto'
import type { QueryRunner } from 'typeorm'

/** Call inside the transaction that changes a displayed local read model. */
export async function advanceLocalReadVersion(q:Pick<QueryRunner,'query'>,batchId:string){
 await q.query("UPDATE hz_fop_collected_batches SET metadata=jsonb_set(metadata,'{localReadRevision}',to_jsonb(coalesce((metadata->>'localReadRevision')::bigint,0)+1)) WHERE id=$1",[batchId])
}

/** Capture progress is not a publication. The revision advances in the same transaction as local read models. */
export function localReadVersion(batch:Record<string,any>):string {
 const m=batch.metadata??{}
 const published=m.localReadRevision??Object.fromEntries(Object.entries(m.timestampSync??{}).filter(([,value]:[string,any])=>value?.publishedWatermark!=null).sort(([a],[b])=>a.localeCompare(b)).map(([key,value]:[string,any])=>[key,value?.publishedWatermark??null]))
 return `${batch.id}:`+createHash('sha256').update(JSON.stringify([
  batch.source_as_of,m.readPublication?.revision,published,batch.exception_data_revision,m.analyticsCaptures,m.entityCaptures,
  m.moneyCaptureUpdatedAt,m.businessStatusProjection,m.manualApprovalReadbackAt,m.paymentTimeReconciliation,m.receiptSupplement,
 ])).digest('hex').slice(0,24)
}
