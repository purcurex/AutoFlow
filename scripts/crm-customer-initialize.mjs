import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {syncDatabaseOptions} from './workbench-sync-runtime.mjs'
const require=createRequire(import.meta.url)
require('reflect-metadata');require('ts-node').register({project:'backend/tsconfig.json',transpileOnly:true})
const {DataSource}=require('typeorm')
const {CrmCustomerBinding1796600000000}=require('../backend/src/database/migrations/1796600000000-CrmCustomerBinding.ts')
const {initializeCustomerOpportunities}=require('../backend/src/modules/opportunities/customer-initialization.ts')
const config=parseEnv(readFileSync('.runtime/production-switch/service.env','utf8'))
const db=await new DataSource({...syncDatabaseOptions(config),migrations:[CrmCustomerBinding1796600000000],migrationsTableName:'typeorm_migrations'}).initialize()
try {
 if(process.argv.includes('--migrate'))await db.runMigrations({transaction:'each'})
 const [actor]=await db.query("SELECT id,organization_workspace_owner_id FROM users WHERE email=$1 AND role='admin' AND account_disabled=false",[process.argv.find(a=>a.startsWith('--actor='))?.slice(8)||'admin@hzdrop.com'])
 if(!actor)throw new Error('Active workspace administrator required')
 const assigned=await db.query('SELECT DISTINCT owner_user_id FROM organization_employees WHERE account_id=$1 AND archived_at IS NULL',[actor.id])
 if(assigned.length>1)throw new Error('Ambiguous administrator workspace')
 const workspaces=[assigned[0]?.owner_user_id||actor.organization_workspace_owner_id||actor.id]
 const result=await initializeCustomerOpportunities(db,actor.id,workspaces,process.argv.includes('--apply'))
 const report={at:new Date().toISOString(),mode:process.argv.includes('--apply')?'apply':'dry-run',...result}
 const dir=resolve('.runtime/crm-customer-initialization');mkdirSync(dir,{recursive:true})
 const filename=resolve(dir,`${report.mode}-${Date.now()}.json`);writeFileSync(filename,JSON.stringify(report,null,2),{mode:0o600})
 console.log(JSON.stringify({...report,skipped:report.skipped.length,reportFile:filename}))
}finally{await db.destroy()}
