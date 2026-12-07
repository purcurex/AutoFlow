import { MigrationInterface, QueryRunner } from 'typeorm'

export class CrmCustomerBinding1796600000000 implements MigrationInterface {
 name='CrmCustomerBinding1796600000000'
 async up(db:QueryRunner) {
  await db.query(`CREATE TABLE crm_customer_refs (
   id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_owner_id uuid NOT NULL REFERENCES users(id),
   tenant_id text NOT NULL,company_id text NOT NULL,source_entity text NOT NULL,source_id text NOT NULL,
   created_at timestamptz NOT NULL DEFAULT now(),
   UNIQUE(workspace_owner_id,tenant_id,company_id,source_entity,source_id));
   CREATE FUNCTION crm_register_customer_ref() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    INSERT INTO crm_customer_refs(workspace_owner_id,tenant_id,company_id,source_entity,source_id)
    SELECT b.workspace_owner_id,b.tenant_id,b.company_id,NEW.source_entity,NEW.source_id
    FROM hz_fop_collected_batches b WHERE b.id=NEW.batch_id AND b.company_id=NEW.company_id
    ON CONFLICT DO NOTHING;
    PERFORM r.id FROM crm_customer_refs r JOIN hz_fop_collected_batches b ON b.id=NEW.batch_id
    WHERE r.workspace_owner_id=b.workspace_owner_id AND r.tenant_id=b.tenant_id AND r.company_id=b.company_id
     AND r.source_entity=NEW.source_entity AND r.source_id=NEW.source_id FOR UPDATE OF r;
    RETURN NEW;
   END $$;
   CREATE TRIGGER crm_customer_ref_sync AFTER INSERT OR UPDATE ON hz_fop_collected_customer_registrations
    FOR EACH ROW EXECUTE FUNCTION crm_register_customer_ref();
   INSERT INTO crm_customer_refs(workspace_owner_id,tenant_id,company_id,source_entity,source_id)
    SELECT DISTINCT b.workspace_owner_id,b.tenant_id,b.company_id,c.source_entity,c.source_id
    FROM hz_fop_collected_customer_registrations c JOIN hz_fop_collected_batches b ON b.id=c.batch_id AND b.company_id=c.company_id ON CONFLICT DO NOTHING;
   ALTER TABLE local_opportunities ADD COLUMN customer_id uuid REFERENCES crm_customer_refs(id), ADD COLUMN customer_store_id text;
   CREATE INDEX idx_opportunity_customer ON local_opportunities(customer_id) WHERE deleted_at IS NULL;
   CREATE TABLE crm_customer_initializations(customer_id uuid PRIMARY KEY REFERENCES crm_customer_refs(id),opportunity_id uuid NOT NULL REFERENCES local_opportunities(id),created_at timestamptz NOT NULL DEFAULT now());
   CREATE TABLE crm_opportunity_leads(lead_id uuid PRIMARY KEY REFERENCES leads(id),opportunity_id uuid NOT NULL REFERENCES local_opportunities(id),created_by uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
   INSERT INTO crm_opportunity_leads(lead_id,opportunity_id,created_by) SELECT source_lead_id,id,created_by FROM local_opportunities WHERE source_lead_id IS NOT NULL AND deleted_at IS NULL;
   CREATE TABLE crm_customer_binding_audit(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),opportunity_id uuid NOT NULL REFERENCES local_opportunities(id),old_customer_id uuid REFERENCES crm_customer_refs(id),new_customer_id uuid REFERENCES crm_customer_refs(id),actor_id uuid NOT NULL REFERENCES users(id),reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());`)
  // The view always reads the current source archive. No cached owner is an authorization source.
  await db.query(`CREATE VIEW crm_customer_directory AS SELECT r.*, c.raw->>'name' AS name,c.raw->>'number' AS number,
   c.raw->>'hzkj_country_name' AS country_name,c.raw->>'hzkj_country_number' AS country_code,
   c.source_owner_user_id,c.raw->>'hzkj_biz_user_name' AS source_owner_name,c.raw->>'enable' AS enabled,
   c.raw->>'status_title' AS source_status,c.created_at AS registered_at,c.captured_at,
   CASE WHEN jsonb_typeof(c.raw->'hzkj_shop_entry')='array' THEN c.raw->'hzkj_shop_entry' ELSE '[]'::jsonb END AS stores,
   CASE WHEN own.n=1 THEN own.account_id END AS owner_user_id,CASE WHEN own.n=1 THEN own.owner_name END AS owner_name
   FROM crm_customer_refs r
   JOIN hz_fop_collected_batches batch ON batch.workspace_owner_id=r.workspace_owner_id AND batch.tenant_id=r.tenant_id AND batch.company_id=r.company_id AND batch.state='active'
   JOIN hz_fop_collected_customer_registrations c ON c.batch_id=batch.id AND c.company_id=r.company_id AND c.source_entity=r.source_entity AND c.source_id=r.source_id
   LEFT JOIN LATERAL (
    SELECT count(DISTINCT u.id) AS n,min(u.id::text)::uuid AS account_id,min(e.name) AS owner_name
    FROM users u JOIN organization_employees e ON e.account_id=u.id AND e.owner_user_id=r.workspace_owner_id AND e.archived_at IS NULL
    JOIN hz_fop_connections con ON con.workspace_owner_id=r.workspace_owner_id AND con.tenant_id=r.tenant_id
    JOIN hz_fop_companies co ON co.connection_id=con.id AND co.source_company_id=r.company_id
    JOIN hz_fop_employee_bindings b ON b.connection_id=con.id AND b.local_account_id=u.id
    WHERE u.fop_tenant_id=r.tenant_id AND u.fop_user_id=c.source_owner_user_id AND NOT u.account_disabled
    AND b.enabled AND b.state IN ('directory_verified','identity_verified') AND b.directory_verified_at<=now()
    AND b.employee_master_id~'^[0-9]+$' AND b.person_record_id~'^[0-9]+$' AND length(btrim(b.employee_number))>0
    AND ((con.status='active' AND co.enabled AND coalesce(con.capabilities->>'offlineCollectedOnly','false')<>'true') OR
     (con.capabilities->>'offlineCollectedOnly'='true' AND b.evidence->>'source' IN ('captured_employee_directory','shared_proxy_directory')
      AND b.evidence->>'workspaceOwnerId'=e.owner_user_id::text AND b.evidence->>'tenantId'=r.tenant_id
      AND b.evidence->>'companyId'=r.company_id AND b.evidence->>'localEmployeeId'=e.id::text
      AND b.evidence->>'selectedFopUserId'=u.fop_user_id))
   ) own ON true`)
 }
 async down(db:QueryRunner) {
  await db.query(`DROP VIEW crm_customer_directory;DROP TABLE crm_customer_binding_audit,crm_opportunity_leads,crm_customer_initializations;
   ALTER TABLE local_opportunities DROP COLUMN customer_store_id,DROP COLUMN customer_id;
   DROP TRIGGER crm_customer_ref_sync ON hz_fop_collected_customer_registrations;DROP FUNCTION crm_register_customer_ref();DROP TABLE crm_customer_refs;`)
 }
}
