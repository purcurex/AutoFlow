import type { MigrationInterface, QueryRunner } from 'typeorm'
export class MergedCollectedSync1796430000000 implements MigrationInterface {
 name='MergedCollectedSync1796430000000'
 async up(q:QueryRunner){await q.query(`
 ALTER TABLE hz_fop_manual_sync_requests ADD COLUMN not_before timestamptz NOT NULL DEFAULT now();
 DROP INDEX hz_fop_manual_sync_active;
 CREATE UNIQUE INDEX hz_fop_manual_sync_pending ON hz_fop_manual_sync_requests(batch_id) WHERE state='pending';
 CREATE UNIQUE INDEX hz_fop_manual_sync_running ON hz_fop_manual_sync_requests(batch_id) WHERE state='running';
 CREATE TABLE hz_fop_manual_sync_subscriptions (
 batch_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), request_key varchar(96) NOT NULL,
 job_id uuid NOT NULL REFERENCES hz_fop_manual_sync_requests(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(batch_id,actor_id,request_key));
 INSERT INTO hz_fop_manual_sync_subscriptions(batch_id,actor_id,request_key,job_id,created_at)
 SELECT batch_id,actor_id,request_key,id,created_at FROM hz_fop_manual_sync_requests;
 CREATE INDEX hz_fop_manual_sync_subscription_recent ON hz_fop_manual_sync_subscriptions(batch_id,actor_id,created_at DESC);
 `)}
 async down(q:QueryRunner){await q.query(`DROP TABLE hz_fop_manual_sync_subscriptions;
 DROP INDEX hz_fop_manual_sync_pending; DROP INDEX hz_fop_manual_sync_running;
 CREATE UNIQUE INDEX hz_fop_manual_sync_active ON hz_fop_manual_sync_requests(batch_id) WHERE state IN ('pending','running');
 ALTER TABLE hz_fop_manual_sync_requests DROP COLUMN not_before;`)}
}
