import { MigrationInterface, QueryRunner } from 'typeorm'

export class OpportunityCustomerCodes1796950000000 implements MigrationInterface {
  name='OpportunityCustomerCodes1796950000000'
  async up(db:QueryRunner):Promise<void> {
    // Keep the historical document number and UUID untouched. This code is stable
    // across customer binding changes; PostgreSQL allocates concurrent inserts.
    await db.query('LOCK TABLE local_opportunities IN ACCESS EXCLUSIVE MODE')
    await db.query('CREATE SEQUENCE local_opportunity_customer_code_seq MINVALUE 1 MAXVALUE 999999 NO CYCLE')
    await db.query('ALTER TABLE local_opportunities ADD COLUMN local_customer_code varchar(8)')
    await db.query(`WITH numbered AS (SELECT id,row_number() OVER (ORDER BY created_at,id) AS n FROM local_opportunities)
      UPDATE local_opportunities o SET local_customer_code='SJ'||lpad(n.n::text,6,'0') FROM numbered n WHERE n.id=o.id`)
    await db.query(`SELECT setval('local_opportunity_customer_code_seq',GREATEST(count(*),1),count(*)>0) FROM local_opportunities`)
    await db.query(`ALTER TABLE local_opportunities
      ALTER COLUMN local_customer_code SET DEFAULT ('SJ'||lpad(nextval('local_opportunity_customer_code_seq')::text,6,'0')),
      ALTER COLUMN local_customer_code SET NOT NULL,
      ADD CONSTRAINT chk_local_customer_code CHECK(local_customer_code~'^SJ[0-9]{6}$'),
      ADD CONSTRAINT uq_local_customer_code UNIQUE(local_customer_code)`)
    await db.query('ALTER SEQUENCE local_opportunity_customer_code_seq OWNED BY local_opportunities.local_customer_code')
  }
  async down(db:QueryRunner):Promise<void> {
    await db.query('ALTER TABLE local_opportunities DROP COLUMN local_customer_code')
  }
}
