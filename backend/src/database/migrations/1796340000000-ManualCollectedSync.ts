import type { MigrationInterface, QueryRunner } from 'typeorm'
export class ManualCollectedSync1796340000000 implements MigrationInterface {
 name='ManualCollectedSync1796340000000'
 async up(q:QueryRunner){await q.query(`CREATE TABLE hz_fop_manual_sync_requests (
 id uuid PRIMARY KEY, batch_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id), request_key varchar(96) NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','running','succeeded','failed')) DEFAULT 'pending',
 result jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
 started_at timestamptz, finished_at timestamptz,
 UNIQUE(batch_id,actor_id,request_key));
 CREATE UNIQUE INDEX hz_fop_manual_sync_active ON hz_fop_manual_sync_requests(batch_id) WHERE state IN ('pending','running');
 CREATE INDEX hz_fop_manual_sync_recent ON hz_fop_manual_sync_requests(batch_id,created_at DESC)`)}
 async down(q:QueryRunner){await q.query('DROP TABLE hz_fop_manual_sync_requests')}
}
