/** Restore a verified custom archive into an EXISTING EMPTY database only.
 * Reads explicit PGHOST/PGPORT/PGUSER/PGDATABASE and PGPASSFILE/PGPASSWORD.
 * Never drops databases, reads private application env files, or calls FOP.
 */
import {createReadStream, statSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {Client} from 'pg'

const args=process.argv.slice(2)
const option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1]}
const dump=option('--dump'), expected=option('--sha256')?.toLowerCase()
if(!dump||!expected||!/^[a-f0-9]{64}$/.test(expected))throw Error('Usage: node restore-empty-database.mjs --dump PATH --sha256 DUMP_SHA256')
for(const key of ['PGHOST','PGPORT','PGUSER','PGDATABASE'])if(!process.env[key])throw Error(`Explicit ${key} is required`)
if(['postgres','template0','template1'].includes(process.env.PGDATABASE))throw Error('System database is not a restore target')
const path=resolve(dump)
if(!statSync(path).isFile())throw Error('Dump must be a regular file')
const hash=createHash('sha256')
for await(const part of createReadStream(path))hash.update(part)
if(hash.digest('hex')!==expected)throw Error('Dump SHA256 mismatch; target untouched')

function command(program,argv,{capture=false}={}){
 return new Promise((done,fail)=>{
  const child=spawn(program,argv,{env:{...process.env,PGOPTIONS:'-c statement_timeout=0 -c lock_timeout=5s'},stdio:['ignore',capture?'pipe':'inherit','inherit']})
  let output='';if(capture)child.stdout.on('data',chunk=>output+=chunk)
  child.on('error',fail);child.on('close',code=>code===0?done(output):fail(Error(`${program} exited ${code}`)))
 })
}
const toolVersion=await command('pg_restore',['--version'],{capture:true})
if(!/PostgreSQL\) (1[6-9]|[2-9]\d)\./.test(toolVersion))throw Error('Use PostgreSQL client tools version 16 or later')
await command('pg_restore',['--list',path],{capture:true})
const db=new Client();await db.connect()
try{
 const {rows:[target]}=await db.query("SELECT current_database() database, current_user username, current_setting('server_version_num')::int server_version_num")
 if(target.server_version_num<160000)throw Error('Target PostgreSQL must be version 16 or later')
 await db.query("SELECT pg_advisory_lock(hashtext(current_database()),hashtext('hyperzone_empty_restore'))")
 const {rows}=await db.query(`SELECT n.nspname||'.'||c.relname object_name FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
  UNION ALL SELECT n.nspname||'.'||p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
   AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
  UNION ALL SELECT n.nspname||'.'||t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
   AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e')
  UNION ALL SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public')`)
 if(rows.length)throw Error(`Target is not empty (${rows.length} objects); nothing restored`)
 console.log(JSON.stringify({stage:'restore_started',target,dump:path,singleTransaction:true}))
 await command('pg_restore',['--dbname',process.env.PGDATABASE,'--no-owner','--no-privileges','--no-tablespaces','--exit-on-error','--single-transaction',path])
 console.log(JSON.stringify({stage:'restore_committed_analyzing'}))
 await db.query('ANALYZE')
 const migrations=(await db.query('SELECT name FROM public.typeorm_migrations ORDER BY timestamp')).rows.map(x=>x.name)
 for(const name of ['PublishedWorkbenchReads1796510000000','CrmCustomerBinding1796600000000'])if(!migrations.includes(name))throw Error(`Restored archive lacks ${name}`)
 const publishedTables=(await db.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='hz_workbench_read'")).rows[0].n
 if(publishedTables!==15)throw Error('Restored published schema must contain 15 tables')
 const invalid=(await db.query('SELECT count(*)::int n FROM pg_index WHERE NOT indisvalid OR NOT indisready')).rows[0].n
 if(invalid)throw Error('Restored database has invalid indexes')
 const tables=['public.users','public.local_opportunities','public.crm_customer_refs','public.hz_fop_collected_orders','hz_workbench_read.hz_fop_collected_orders','hz_workbench_read.publications']
 const counts={};for(const table of tables)counts[table]=(await db.query(`SELECT count(*)::text n FROM ${table}`)).rows[0].n
 console.log(JSON.stringify({stage:'restore_verified',database:target.database,migrations:migrations.length,publishedTables,invalidIndexes:invalid,counts,upstreamCalled:false}))
}finally{await db.end()}
