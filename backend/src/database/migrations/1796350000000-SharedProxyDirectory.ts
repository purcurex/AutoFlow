import type { MigrationInterface, QueryRunner } from 'typeorm'
export class SharedProxyDirectory1796350000000 implements MigrationInterface {
 name='SharedProxyDirectory1796350000000'
 async up(q:QueryRunner){await q.query(`CREATE TABLE hz_fop_directory_snapshots (
 tenant_id varchar(100) NOT NULL, company_id varchar(32) NOT NULL,
 payload jsonb NOT NULL, updated_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,company_id))`)}
 async down(q:QueryRunner){await q.query('DROP TABLE hz_fop_directory_snapshots')}
}
