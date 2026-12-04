import type { MigrationInterface, QueryRunner } from 'typeorm'
import { zeroAmountSampleOrderSql } from '../../modules/fop-data/order-document-type'

/** Free sample orders legitimately have no receipt. Preserve independent exceptions. */
export class SampleOrderReceiptPolicy1796100000000 implements MigrationInterface {
 name='SampleOrderReceiptPolicy1796100000000'
 async up(q:QueryRunner):Promise<void>{
  const [{sql}]=await q.query("SELECT pg_get_functiondef('hz_exception_evaluate_order_v7(uuid,text,boolean)'::regprocedure) sql")
  const zero=zeroAmountSampleOrderSql()
  const anchors=['CASE WHEN payment_missing THEN',"CASE WHEN raw_bill_status='C' AND raw_order_status IN ('2','3','4','5') AND raw_payment_status='0'", "WHEN raw_order_status IN ('2','3','4','5') AND (raw_payment_status IS NULL"]
  if(anchors.some(a=>!sql.includes(a)))throw Error('sample_receipt_evaluator_source_mismatch')
  await q.query(sql.replace('hz_exception_evaluate_order_v7(', 'hz_exception_evaluate_order_v8(')
   .replace(anchors[0],()=>`CASE WHEN NOT ${zero} AND payment_missing THEN`)
   .replace(anchors[1],()=>`CASE WHEN NOT ${zero} AND raw_bill_status='C' AND raw_order_status IN ('2','3','4','5') AND raw_payment_status='0'`)
   .replace(anchors[2],()=>`WHEN NOT ${zero} AND raw_order_status IN ('2','3','4','5') AND (raw_payment_status IS NULL`)
   .replace("'source-audit-v7'","'source-audit-v8'"))
  await this.switch(q,7,8)
 }
 private async switch(q:QueryRunner,from:number,to:number){
  const [{sql}]=await q.query("SELECT pg_get_functiondef('hz_exception_recheck_v1(uuid,text,text,boolean)'::regprocedure) sql")
  const call=`hz_exception_evaluate_order_v${from}(p_batch,p_id,p_dispatch)`
  if(!sql.includes(call)||!sql.includes(`exception_rule_version=${from}`))throw Error('sample_receipt_recheck_source_mismatch')
  await q.query(sql.replace(call,`hz_exception_evaluate_order_v${to}(p_batch,p_id,p_dispatch)`).replaceAll(`exception_rule_version=${from}`,`exception_rule_version=${to}`))
  await q.query("SELECT hz_exception_enqueue_v1(batch_id,'order',source_id) FROM hz_fop_collected_orders WHERE coalesce(raw->'hzkj_billtype'->>'number',raw->>'hzkj_billtype_number')='hzkj_orders_BT_Sample'")
  await q.query('SELECT hz_exception_flush_v1(id) FROM hz_fop_collected_batches')
 }
 async down(q:QueryRunner):Promise<void>{await this.switch(q,8,7);await q.query('DROP FUNCTION hz_exception_evaluate_order_v8(uuid,text,boolean)')}
}
