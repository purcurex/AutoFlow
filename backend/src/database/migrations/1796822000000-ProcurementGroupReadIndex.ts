import type {MigrationInterface,QueryRunner} from 'typeorm'
/** Group queries intentionally include facts without nativeProcurementCaptured. */
export class ProcurementGroupReadIndex1796822000000 implements MigrationInterface {
 async up(q:QueryRunner){
  for(const schema of ['public','hz_workbench_read'])await q.query(`CREATE INDEX ix_collected_procurement_group_pending ON ${schema}.hz_fop_collected_orders(batch_id,owner_employee_id,source_id)
   WHERE raw_bill_status='C' AND raw_payment_status='1' AND raw_order_status IN ('2','3','4','5')
   AND display->'procurementQueueFlags'->>'pending'='true'`)
 }
 async down(q:QueryRunner){for(const schema of ['public','hz_workbench_read'])await q.query(`DROP INDEX ${schema}.ix_collected_procurement_group_pending`)}
}
