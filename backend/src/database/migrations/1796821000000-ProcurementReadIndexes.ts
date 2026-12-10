import type {MigrationInterface,QueryRunner} from 'typeorm'
export class ProcurementReadIndexes1796821000000 implements MigrationInterface {
 async up(q:QueryRunner){
  for(const schema of ['public','hz_workbench_read'])for(const [suffix,statuses,flag] of [['pending',"'2','3','4','5'",'pending'],['shipping',"'1','2','3','4','5','no'",'shipping']]){
   await q.query(`CREATE INDEX ix_collected_procurement_${suffix}_page ON ${schema}.hz_fop_collected_orders
    (batch_id,paid_at DESC NULLS LAST,source_id) INCLUDE(owner_employee_id,country_code,warehouse_code,total_quantity)
    WHERE raw_order_status IN (${statuses}) AND raw_payment_status='1' AND raw_bill_status='C'
    AND display->>'nativeProcurementCaptured'='true' AND display->'procurementQueueFlags'->>'${flag}'='true'`)
  }
 }
 async down(q:QueryRunner){for(const schema of ['public','hz_workbench_read'])for(const suffix of ['pending','shipping'])await q.query(`DROP INDEX ${schema}.ix_collected_procurement_${suffix}_page`)}
}
