import type { MigrationInterface, QueryRunner } from 'typeorm'
import { PUBLISHED_READ_TABLES, publishReadTransaction } from '../../modules/workbench-replica/published-read-store'

export class PublishedWorkbenchReads1796510000000 implements MigrationInterface {
 name='PublishedWorkbenchReads1796510000000'
 async up(q:QueryRunner):Promise<void>{
  await q.query('CREATE SCHEMA hz_workbench_read')
  await q.query('CREATE TABLE hz_workbench_read.publications(batch_id uuid PRIMARY KEY,revision bigint NOT NULL,published_at timestamptz NOT NULL,reason text NOT NULL)')
  // LIKE copies columns/indexes, deliberately no source foreign keys or projection triggers.
  for(const table of PUBLISHED_READ_TABLES)await q.query(`CREATE TABLE hz_workbench_read.${table} (LIKE public.${table} INCLUDING ALL)`)
  for(const batch of await q.query("SELECT id FROM public.hz_fop_collected_batches WHERE state='active' ORDER BY id"))await publishReadTransaction(q,batch.id,'upgrade_baseline')
 }
 async down(q:QueryRunner):Promise<void>{
  for(const table of [...PUBLISHED_READ_TABLES].reverse())await q.query(`DROP TABLE hz_workbench_read.${table}`)
  await q.query('DROP TABLE hz_workbench_read.publications');await q.query('DROP SCHEMA hz_workbench_read')
 }
}
