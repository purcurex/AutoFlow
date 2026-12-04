import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {productionReadiness} from './production-readiness.mjs'
const base={NODE_ENV:'production',DB_HOST:'db.internal',DB_PORT:'5432',DB_DATABASE:'hyperzone',DB_USERNAME:'hyperzone',DB_PASSWORD:'a-secure-database-secret',DB_SYNCHRONIZE:'false',DB_MIGRATIONS_RUN:'false',JWT_SECRET:'x'.repeat(48),SMTP_HOST:'mail.internal',SMTP_USER:'service',SMTP_PASS:'mail-secret',WORKBENCH_READ_MODE:'local',WORKBENCH_MOCK_ENABLED:'false',FOP_QUERIES_PAUSED:'true',WORKBENCH_SYNC_ENABLED:'false',WORKBENCH_AUTOMATIC_CALLS_ENABLED:'false',WORKBENCH_TIMESTAMP_SYNC_ENABLED:'false',WORKBENCH_COLLECTED_ENABLED:'false'}
test('database preparation permits source IDs to remain absent, never says source is ready',()=>{const r=productionReadiness(base);assert.equal(r.databaseReady,true);assert.equal(r.sourceConfigurationReady,false);assert.equal(r.upstreamCalled,false);assert.ok(r.missingSource.includes('FOP_REPLICA_COMPANY_ID'))})
test('placeholders, schema auto-sync and mixed production modes fail preparation',()=>{
 for(const patch of [{DB_PASSWORD:'replace-with-a-strong-database-password'},{JWT_SECRET:'replace-with-at-least-32-random-characters'},{DB_SYNCHRONIZE:'true'},{DB_MIGRATIONS_RUN:'true'},{NODE_ENV:'development'}])assert.equal(productionReadiness({...base,...patch}).databaseReady,false)
 assert.ok(!JSON.stringify(productionReadiness({...base,DB_PASSWORD:'private-secret'})).includes('private-secret'))
})

test('normal synchronization is not a database preparation failure; pause remains visible separately',()=>{
 const active={...base,FOP_QUERIES_PAUSED:'false',WORKBENCH_SYNC_ENABLED:'true',WORKBENCH_AUTOMATIC_CALLS_ENABLED:'true',WORKBENCH_TIMESTAMP_SYNC_ENABLED:'true',WORKBENCH_COLLECTED_ENABLED:'true',FOP_MANUAL_APPROVAL_ENABLED:'true',FOP_MANUAL_INVENTORY_ENABLED:'true',FOP_MANUAL_SUPPLIER_CONTACT_ENABLED:'true'}
 const result=productionReadiness(active)
 assert.equal(result.databaseReady,true)
 assert.equal(result.activationReady,true)
 assert.equal(result.runtimeConfigurationReady,false) // Credentials are still absent.
 assert.equal(result.upstreamCalled,false)
 const paused=productionReadiness(base)
 assert.equal(paused.databaseReady,true)
 assert.equal(paused.activationReady,false)
 assert.ok(paused.activationBlockers.includes('FOP_QUERIES_PAUSED=false'))
 for(const key of ['WORKBENCH_SYNC_ENABLED','WORKBENCH_AUTOMATIC_CALLS_ENABLED','WORKBENCH_TIMESTAMP_SYNC_ENABLED','WORKBENCH_COLLECTED_ENABLED','FOP_MANUAL_APPROVAL_ENABLED','FOP_MANUAL_INVENTORY_ENABLED','FOP_MANUAL_SUPPLIER_CONTACT_ENABLED']){
  const disabled=productionReadiness({...active,[key]:'false'})
  assert.equal(disabled.activationReady,false)
  assert.ok(disabled.activationBlockers.includes(key+'=true'))
 }
})

test('complete active configuration passes while missing source identity still blocks runtime',()=>{
 const active={...base,FOP_DATA_MODE:'kingdee',WORKBENCH_TIMESTAMP_ENVIRONMENT:'production',FOP_QUERIES_PAUSED:'false',WORKBENCH_SYNC_ENABLED:'true',WORKBENCH_AUTOMATIC_CALLS_ENABLED:'true',WORKBENCH_TIMESTAMP_SYNC_ENABLED:'true',WORKBENCH_COLLECTED_ENABLED:'true',FOP_MANUAL_APPROVAL_ENABLED:'true',FOP_MANUAL_INVENTORY_ENABLED:'true',FOP_MANUAL_SUPPLIER_CONTACT_ENABLED:'true',FOP_REPLICA_TENANT_ID:'tenant',FOP_REPLICA_COMPANY_ID:'200001',FOP_REPLICA_ORG_NUMBER:'org',FOP_KINGDEE_TENANT_ID:'tenant',FOP_KINGDEE_ORGANIZATION_IDS:'200001',FOP_KINGDEE_USER_ID:'300001',FOP_OPENAPI_BASE_URL:'https://fop.internal',FOP_OPENAPI_ALLOWED_ORIGIN:'https://fop.internal',FOP_KINGDEE_TOKEN_URL:'https://fop.internal/kapi/oauth2/getToken',FOP_KINGDEE_ANALYTICS_PERMISSIONS_URL:'https://fop.internal/permissions'}
 for(const prefix of ['FOP_KINGDEE_','FOP_OPENAPI_'])for(const key of ['IDENTITY','CLIENT_ID','CLIENT_SECRET','ACCOUNT_ID','USERNAME'])active[prefix+key]='configured-'+key.toLowerCase()
 assert.equal(productionReadiness(active).runtimeConfigurationReady,true)
 assert.equal(productionReadiness({...active,FOP_KINGDEE_CLIENT_SECRET:''}).runtimeConfigurationReady,false)
 assert.equal(productionReadiness({...active,FOP_QUERIES_PAUSED:'true'}).runtimeConfigurationReady,false)
})

test('deployment profiles enable normal operations and contain parseable JSON maps, no manual pause defaults',()=>{
 for(const file of ['.env.production.example','.env.fop-production-sync.example']){
  const config=parseEnv(readFileSync(new URL('../../deployment/'+file,import.meta.url),'utf8'))
  assert.equal(productionReadiness(config).activationReady,true)
  assert.equal(config.WORKBENCH_RELATION_REFRESH_LIMIT,'500')
  for(const key of ['FOP_KINGDEE_DEPARTMENT_MAP','FOP_KINGDEE_ORGANIZATION_NUMBERS','FOP_KINGDEE_WAREHOUSE_MAP','FOP_KINGDEE_STOCK_WAREHOUSE_CODE_MAP'])if(config[key])assert.doesNotThrow(()=>JSON.parse(config[key]))
 }
})

test('production mail dependency preserves SMTP message construction without sending mail',async()=>{
 const {createRequire}=await import('node:module');const require=createRequire(new URL('../../backend/package.json',import.meta.url));const mail=require('nodemailer')
 const transport=mail.createTransport({jsonTransport:true});const sent=await transport.sendMail({from:'system@example.invalid',to:'user@example.invalid',subject:'deployment-check',html:'<p>verification</p>'});const message=JSON.parse(sent.message)
 assert.equal(message.to[0].address,'user@example.invalid');assert.equal(message.subject,'deployment-check');assert.equal(message.html,'<p>verification</p>')
})

test('source readiness requires explicit production mode and real provider selection',()=>{
 for(const config of [base,{...base,WORKBENCH_TIMESTAMP_ENVIRONMENT:'test',FOP_DATA_MODE:'demo'}]){const result=productionReadiness(config);assert.ok(result.missingSource.includes('WORKBENCH_TIMESTAMP_ENVIRONMENT=production'));assert.ok(result.missingSource.includes('FOP_DATA_MODE=kingdee'))}
})
