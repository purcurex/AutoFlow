import type {MigrationInterface,QueryRunner} from 'typeorm'
export class LocalQueryRevisions1796810000000 implements MigrationInterface {
 async up(q:QueryRunner){
  await q.query(`CREATE TABLE IF NOT EXISTS public.hz_local_query_revisions(key text PRIMARY KEY,revision bigint NOT NULL DEFAULT 0,generation uuid NOT NULL DEFAULT gen_random_uuid());
   INSERT INTO public.hz_local_query_revisions(key) VALUES('authorization'),('chain-reset') ON CONFLICT DO NOTHING;
   CREATE OR REPLACE FUNCTION public.hz_query_auth_changed() RETURNS trigger LANGUAGE plpgsql AS $$
   DECLARE changed boolean;
   BEGIN
    IF TG_OP='UPDATE' THEN SELECT EXISTS((SELECT to_jsonb(n) FROM new_rows n EXCEPT SELECT to_jsonb(o) FROM old_rows o) UNION (SELECT to_jsonb(o) FROM old_rows o EXCEPT SELECT to_jsonb(n) FROM new_rows n)) INTO changed;
    ELSIF TG_OP='INSERT' THEN SELECT EXISTS(SELECT 1 FROM new_rows) INTO changed;
    ELSIF TG_OP='DELETE' THEN SELECT EXISTS(SELECT 1 FROM old_rows) INTO changed;
    ELSE changed:=true; END IF;
    IF changed THEN UPDATE public.hz_local_query_revisions SET revision=revision+1 WHERE key='authorization'; END IF;
    RETURN NULL;
   END $$;
   CREATE OR REPLACE FUNCTION public.hz_query_chain_changed() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
    IF TG_OP='TRUNCATE' THEN UPDATE public.hz_local_query_revisions SET revision=revision+1 WHERE key='chain-reset';
    ELSIF TG_OP='UPDATE' THEN
     INSERT INTO public.hz_local_query_revisions AS v(key,revision)
     SELECT 'chain:'||r.batch_id,1 FROM (
      (SELECT * FROM new_rows EXCEPT SELECT * FROM old_rows) UNION (SELECT * FROM old_rows EXCEPT SELECT * FROM new_rows)
     ) r WHERE coalesce(to_jsonb(r)->>'entity_type','')<>'api_bill_relations' GROUP BY r.batch_id
     ON CONFLICT(key) DO UPDATE SET revision=v.revision+1;
    ELSIF TG_OP='INSERT' THEN
     INSERT INTO public.hz_local_query_revisions AS v(key,revision) SELECT 'chain:'||r.batch_id,1 FROM new_rows r
     WHERE coalesce(to_jsonb(r)->>'entity_type','')<>'api_bill_relations' GROUP BY r.batch_id ON CONFLICT(key) DO UPDATE SET revision=v.revision+1;
    ELSE
     INSERT INTO public.hz_local_query_revisions AS v(key,revision) SELECT 'chain:'||r.batch_id,1 FROM old_rows r
     WHERE coalesce(to_jsonb(r)->>'entity_type','')<>'api_bill_relations' GROUP BY r.batch_id ON CONFLICT(key) DO UPDATE SET revision=v.revision+1;
    END IF;
    RETURN NULL;
   END $$;`)
  for(const [kind,tables] of [['auth',['users','organization_nodes','organization_employees','hz_fop_connections','hz_fop_companies','hz_fop_employee_bindings']],['chain',['hz_fop_collected_orders','hz_fop_collected_entities','hz_fop_collected_analytics_facts']]] as const){
   for(const table of tables)for(const op of ['INSERT','UPDATE','DELETE','TRUNCATE']){
    const name=`hz_query_${kind}_${op.toLowerCase()}`
    const references=op==='INSERT'?'REFERENCING NEW TABLE AS new_rows':op==='DELETE'?'REFERENCING OLD TABLE AS old_rows':op==='UPDATE'?'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows':''
    await q.query(`DROP TRIGGER IF EXISTS ${name} ON public.${table}; CREATE TRIGGER ${name} AFTER ${op} ON public.${table} ${references} FOR EACH STATEMENT EXECUTE FUNCTION public.hz_query_${kind}_changed()`)
   }
  }
 }
 async down(q:QueryRunner){
  for(const [kind,tables] of [['auth',['users','organization_nodes','organization_employees','hz_fop_connections','hz_fop_companies','hz_fop_employee_bindings']],['chain',['hz_fop_collected_orders','hz_fop_collected_entities','hz_fop_collected_analytics_facts']]] as const)
   for(const table of tables)for(const op of ['insert','update','delete','truncate'])await q.query(`DROP TRIGGER IF EXISTS hz_query_${kind}_${op} ON public.${table}`)
  await q.query('DROP FUNCTION public.hz_query_auth_changed(); DROP FUNCTION public.hz_query_chain_changed(); DROP TABLE public.hz_local_query_revisions')
 }
}
