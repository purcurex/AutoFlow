import type {MigrationInterface,QueryRunner} from 'typeorm'
import {PUBLISHED_READ_TABLES} from '../../modules/workbench-replica/published-read-store'
/** Only primary keys are queued; source payloads remain in their existing tables. */
export class IncrementalReadPublication1796820000000 implements MigrationInterface {
 async up(q:QueryRunner){
  await q.query(`CREATE TABLE public.hz_read_publication_dirty(
   batch_id uuid NOT NULL,table_name text NOT NULL,row_key jsonb NOT NULL,version bigint NOT NULL DEFAULT 1,
   PRIMARY KEY(batch_id,table_name,row_key));
   CREATE TABLE public.hz_read_publication_state(batch_id uuid PRIMARY KEY,baseline_ready boolean NOT NULL DEFAULT false,last_full_verified_at timestamptz);
   INSERT INTO public.hz_read_publication_state(batch_id) SELECT id FROM public.hz_fop_collected_batches;
   CREATE FUNCTION public.hz_track_read_publication() RETURNS trigger LANGUAGE plpgsql AS $$
   DECLARE changed_sql text; scoped_sql text; key_sql text; statement_sql text;
   BEGIN
    IF TG_OP='TRUNCATE' THEN UPDATE public.hz_read_publication_state SET baseline_ready=false; RETURN NULL; END IF;
    IF TG_OP='INSERT' THEN changed_sql:='SELECT to_jsonb(n) AS data FROM new_rows n';
    ELSIF TG_OP='DELETE' THEN changed_sql:='SELECT to_jsonb(o) AS data FROM old_rows o';
    ELSE changed_sql:='(SELECT to_jsonb(n)-''captured_at'' AS data FROM new_rows n EXCEPT SELECT to_jsonb(o)-''captured_at'' FROM old_rows o) UNION (SELECT to_jsonb(o)-''captured_at'' FROM old_rows o EXCEPT SELECT to_jsonb(n)-''captured_at'' FROM new_rows n)'; END IF;
    SELECT 'jsonb_build_object('||string_agg(quote_literal(k)||',r.data->'||quote_literal(k),',')||')' INTO key_sql FROM jsonb_array_elements_text(TG_ARGV[0]::jsonb) k;
    IF TG_ARGV[1]='id' OR TG_ARGV[1]='batch_id' THEN
     scoped_sql:='SELECT (r.data->>'||quote_literal(TG_ARGV[1])||')::uuid batch_id,'||key_sql||' row_key FROM affected r';
    ELSIF TG_ARGV[1]='dataset_id' THEN
     scoped_sql:='SELECT substring(ds.snapshot_id from 11)::uuid batch_id,'||key_sql||' row_key FROM affected r JOIN public.hz_fop_datasets ds ON ds.id=(r.data->>''dataset_id'')::uuid WHERE ds.snapshot_id ~ ''^collected:[0-9a-f-]{36}$''';
    ELSE
     scoped_sql:='SELECT substring(ds.snapshot_id from 11)::uuid batch_id,'||key_sql||' row_key FROM affected r JOIN (SELECT id,dataset_id FROM public.hz_fop_source_documents UNION SELECT id,dataset_id FROM hz_workbench_read.hz_fop_source_documents) d ON d.id=(r.data->>''document_id'')::uuid JOIN public.hz_fop_datasets ds ON ds.id=d.dataset_id WHERE ds.snapshot_id ~ ''^collected:[0-9a-f-]{36}$''';
    END IF;
    statement_sql:='WITH affected AS ('||changed_sql||'), scoped AS ('||scoped_sql||') INSERT INTO public.hz_read_publication_dirty AS dirty(batch_id,table_name,row_key) SELECT DISTINCT batch_id,'||quote_literal(TG_TABLE_NAME)||',row_key FROM scoped WHERE batch_id IS NOT NULL ON CONFLICT(batch_id,table_name,row_key) DO UPDATE SET version=dirty.version+1';
    EXECUTE statement_sql;
    -- Moving a document changes the scope of otherwise unchanged child lines too.
    IF TG_TABLE_NAME='hz_fop_source_documents' THEN
     EXECUTE 'WITH affected AS ('||changed_sql||'), scoped AS ('||scoped_sql||') INSERT INTO public.hz_read_publication_dirty AS dirty(batch_id,table_name,row_key) SELECT DISTINCT s.batch_id,''hz_fop_source_lines'',jsonb_build_object(''id'',l.id) FROM scoped s JOIN (SELECT id,document_id FROM public.hz_fop_source_lines UNION SELECT id,document_id FROM hz_workbench_read.hz_fop_source_lines) l ON l.document_id=(s.row_key->>''id'')::uuid ON CONFLICT(batch_id,table_name,row_key) DO UPDATE SET version=dirty.version+1';
    END IF;
    RETURN NULL;
   END $$;`)
  for(const table of PUBLISHED_READ_TABLES){
   const columns:{name:string;key:boolean}[]=await q.query("SELECT a.attname name,EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=a.attrelid AND i.indisprimary AND a.attnum=ANY(i.indkey)) key FROM pg_attribute a WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum",['public.'+table])
   const keys=columns.filter(c=>c.key).map(c=>c.name),scope=table==='hz_fop_collected_batches'?'id':columns.some(c=>c.name==='batch_id')?'batch_id':columns.some(c=>c.name==='dataset_id')?'dataset_id':'document_id'
   for(const op of ['INSERT','UPDATE','DELETE','TRUNCATE']){
    const refs=op==='INSERT'?'REFERENCING NEW TABLE AS new_rows':op==='DELETE'?'REFERENCING OLD TABLE AS old_rows':op==='UPDATE'?'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows':''
    await q.query(`CREATE TRIGGER hz_read_dirty_${op.toLowerCase()} AFTER ${op} ON public.${table} ${refs} FOR EACH STATEMENT EXECUTE FUNCTION public.hz_track_read_publication('${JSON.stringify(keys)}','${scope}')`)
   }
  }
 }
 async down(q:QueryRunner){
  for(const table of PUBLISHED_READ_TABLES)for(const op of ['insert','update','delete','truncate'])await q.query(`DROP TRIGGER IF EXISTS hz_read_dirty_${op} ON public.${table}`)
  await q.query('DROP FUNCTION public.hz_track_read_publication(); DROP TABLE public.hz_read_publication_dirty; DROP TABLE public.hz_read_publication_state')
 }
}
