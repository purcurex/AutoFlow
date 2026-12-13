// Real SQL regression using transaction-scoped temporary tables only; no business writes.
require('ts-node').register({project:'backend/tsconfig.json',transpileOnly:true})
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {Client}=require('pg'),{randomUUID}=require('node:crypto')
const {OpportunityCustomerCodes1796950000000}=require('../migrations/1796950000000-OpportunityCustomerCodes')
const {environmentFiles}=require('../../config/env-files')
const base=path.resolve('backend'),env={...process.env}
for(const file of environmentFiles(env,fs.readFileSync(path.join(base,'.env'),'utf8'))) {
 const p=path.join(base,file);if(fs.existsSync(p))for(const [k,v] of Object.entries(require('dotenv').parse(fs.readFileSync(p))))if(env[k]===undefined)env[k]=v
}
assert.ok(['localhost','127.0.0.1'].includes(env.DB_HOST||'localhost'))
const c=new Client({host:env.DB_HOST||'localhost',port:Number(env.DB_PORT||5432),user:env.DB_USERNAME,password:env.DB_PASSWORD,database:env.DB_DATABASE})
;(async()=>{await c.connect();const schema='test_customer_code_'+randomUUID().replace(/-/g,'');try{
 await c.query('CREATE SCHEMA '+schema);await c.query('SET search_path TO '+schema)
 await c.query('CREATE TABLE local_opportunities(id uuid PRIMARY KEY,number text,customer_id uuid,created_at timestamptz DEFAULT now())')
 const old1=randomUUID(),old2=randomUUID();await c.query("INSERT INTO local_opportunities(id,number,created_at) VALUES($1,'legacy1','2026-01-01'),($2,'legacy2','2026-02-01')",[old1,old2])
 const migration=new OpportunityCustomerCodes1796950000000(),runner={query:async(q,p)=>(await c.query(q,p)).rows}
 await c.query('BEGIN');await migration.up(runner);await c.query('COMMIT')
 const codes=(await c.query('SELECT * FROM local_opportunities ORDER BY created_at')).rows
 assert.equal(codes[0].local_customer_code,'SJ000001');assert.equal(codes[1].local_customer_code,'SJ000002');assert.equal(codes[0].number,'legacy1')
 const config=c.connectionParameters
 const clients=Array.from({length:8},()=>new Client({host:config.host,port:config.port,user:config.user,password:config.password,database:config.database}))
 const allocations=await Promise.all(clients.map(async client=>{await client.connect();try{const r=await client.query(`INSERT INTO ${schema}.local_opportunities(id,number) VALUES($1,$2) RETURNING local_customer_code`,[randomUUID(),'new']);return r.rows[0].local_customer_code}finally{await client.end()}}))
 assert.equal(new Set(allocations).size,8);assert(allocations.every(code=>/^SJ[0-9]{6}$/.test(code)))
 await c.query('UPDATE local_opportunities SET customer_id=$1 WHERE id=$2',[randomUUID(),old1]);assert.equal((await c.query('SELECT local_customer_code FROM local_opportunities WHERE id=$1',[old1])).rows[0].local_customer_code,'SJ000001')
 await assert.rejects(c.query("INSERT INTO local_opportunities(id,local_customer_code) VALUES($1,'SJ000001')",[randomUUID()]),e=>e.code==='23505')
 await c.query("SELECT setval('local_opportunity_customer_code_seq',999999,true)")
 await assert.rejects(c.query('INSERT INTO local_opportunities(id) VALUES($1)',[randomUUID()]),e=>e.code==='2200H')
 await migration.down(runner);assert.equal((await c.query("SELECT to_regclass('local_opportunity_customer_code_seq') AS value")).rows[0].value,null)
 console.log('PASS: deterministic backfill, historical identity retained, 8 concurrent unique codes, binding stability, duplicate rejection, exhausted sequence rejection, rollback')
 }finally{await c.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await c.end()}})().catch(e=>{console.error(e.message);process.exitCode=1})
