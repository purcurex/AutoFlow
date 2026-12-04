import type { MigrationInterface, QueryRunner } from 'typeorm'
export class ExpireCollectedSyncQueue1796431000000 implements MigrationInterface {
 name='ExpireCollectedSyncQueue1796431000000'
 async up(q:QueryRunner){await q.query(`ALTER TABLE hz_fop_manual_sync_requests DROP CONSTRAINT hz_fop_manual_sync_requests_state_check;
 ALTER TABLE hz_fop_manual_sync_requests ADD CONSTRAINT hz_fop_manual_sync_requests_state_check CHECK(state IN ('pending','running','succeeded','failed','cancelled'));`)}
 async down(q:QueryRunner){await q.query(`ALTER TABLE hz_fop_manual_sync_requests DROP CONSTRAINT hz_fop_manual_sync_requests_state_check;
 ALTER TABLE hz_fop_manual_sync_requests ADD CONSTRAINT hz_fop_manual_sync_requests_state_check CHECK(state IN ('pending','running','succeeded','failed'));`)}
}
