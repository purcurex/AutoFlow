// Real SQL regression using transaction-scoped temporary tables only; no business writes.
require('ts-node').register({project:'backend/tsconfig.json',transpileOnly:true})
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {Client}=require('pg'),{randomUUID}=require('node:crypto')
const {readCrmOwnership}=require('../../modules/users/crm-ownership')
const {environmentFiles}=require('../../config/env-files')
const base=path.resolve('backend'),env={...process.env}
for(const file of environmentFiles(env,fs.readFileSync(path.join(base,'.env'),'utf8'))) {
 const p=path.join(base,file);if(fs.existsSync(p))for(const [k,v] of Object.entries(require('dotenv').parse(fs.readFileSync(p))))if(env[k]===undefined)env[k]=v
}
assert.ok(['localhost','127.0.0.1'].includes(env.DB_HOST||'localhost'))
const c=new Client({host:env.DB_HOST||'localhost',port:Number(env.DB_PORT||5432),user:env.DB_USERNAME,password:env.DB_PASSWORD,database:env.DB_DATABASE})
;(async()=>{await c.connect();try{await c.query('BEGIN');
 await c.query('CREATE TEMP TABLE users(id uuid,username text,business_department_id text,organization_workspace_owner_id uuid) ON COMMIT DROP')
 await c.query('CREATE TEMP TABLE organization_employees(id uuid,account_id uuid,owner_user_id uuid,name text,department_id uuid,archived_at timestamptz,created_at timestamptz) ON COMMIT DROP')
 await c.query('CREATE TEMP TABLE organization_nodes(id uuid,owner_user_id uuid,name text) ON COMMIT DROP')
 const [workspace,foreign,admin,personal,unbound,office,it,foreignDept]=Array.from({length:8},randomUUID)
 await c.query('INSERT INTO organization_nodes VALUES ($1,$2,$3),($4,$2,$5),($6,$7,$8)',[office,workspace,'总经办',it,'信息管理部',foreignDept,foreign,'其他公司'])
 await c.query('INSERT INTO users VALUES($1,$2,$3,$4),($5,$6,$3,$4),($7,$8,$9,$4)',[admin,'Admin',office,workspace,personal,'mason@hzdrop.com',unbound,'Unbound',foreignDept])
 await c.query('INSERT INTO organization_employees VALUES($1,$2,$3,$4,$5,NULL,now())',[randomUUID(),personal,workspace,'李铭嵩（Mason）',it])
 const result=await readCrmOwnership({query:async(q,p)=>(await c.query(q,p)).rows},[admin,personal,unbound])
 assert.equal(result.get(admin).ownerName,'Admin');assert.equal(result.get(admin).departmentName,'总经办')
 assert.equal(result.get(personal).ownerName,'李铭嵩（Mason）');assert.equal(result.get(personal).departmentName,'信息管理部')
 assert.equal(result.get(unbound).departmentName,null)
 console.log('PASS: Admin local department, personal employee precedence, company isolation')
 }finally{await c.query('ROLLBACK');await c.end()}})().catch(e=>{console.error(e.message);process.exitCode=1})
