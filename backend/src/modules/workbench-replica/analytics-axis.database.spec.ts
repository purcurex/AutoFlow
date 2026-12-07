import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { analyticsAxisPeriods } from './analytics-axis-reference'
import { dashboardAnalyticsQuery } from './dashboard-analytics-query'
const { Client } = require('pg')
const integration=process.env.RUN_ANALYTICS_AXIS_SQL_TEST==='1'?describe:describe.skip

integration('calendar axis references in isolated PostgreSQL temporary tables',()=>{
 let db:any
 const periods=analyticsAxisPeriods(new Date('2026-12-04T00:00:00Z'))
 const members=[{employeeId:'allowed',fopUserId:'u1',name:'Alice',departmentId:'d1',departmentName:'业务一部'},{employeeId:'denied',fopUserId:'u2',name:'Bob',departmentId:'d2',departmentName:'业务二部'}]
 beforeAll(async()=>{
  const env=parseEnv(readFileSync(resolve(__dirname,'../../../.env.workbench.local'),'utf8'))
  if(env.DB_HOST!=='127.0.0.1'||env.DB_PORT!=='55432'||env.DB_DATABASE!=='autoflow_local_demo')throw Error('Local test database required')
  db=new Client({host:env.DB_HOST,port:+env.DB_PORT,user:env.DB_USERNAME,password:env.DB_PASSWORD,database:env.DB_DATABASE})
  await db.connect();await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='15s'")
  await db.query(`CREATE TEMP TABLE hz_fop_collected_analytics_facts(batch_id text,company_id text,entity_type text,source_id text,document_number text,paid_at timestamptz,owner_employee_id text,raw jsonb,facts jsonb,quantity numeric,raw_status text,currency_code text);
   CREATE TEMP TABLE hz_fop_collected_customer_registrations(batch_id text,company_id text,source_id text,source_entity text,source_owner_user_id text,created_at timestamptz)`)
  for(const [id,date,owner,amount,warehouse] of [
   ['cur','2026-12-02','allowed','10','HangZhou'],['prev','2026-11-05','allowed','100','HangZhou'],['past','2026-08-05','allowed','300','HangZhou'],
   ['no-access','2026-11-05','denied','999999','HangZhou'],['other-warehouse','2026-11-05','allowed','888888','ShenZhen'],['too-old','2026-06-05','allowed','777777','HangZhou'],
  ]){
   const facts={customer:{id:'c-'+id,name:'Customer'},warehouse:{number:warehouse,name:warehouse},scope:{verified:true,companyId:'100000'},sourceOwnershipVerified:true}
   await db.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','fulfillment',$1,$1,$2,$3,$4,$5,3,'C','USD')`,[id,date,owner,JSON.stringify({hzkj_total_amount:amount,hzkj_receipt_status:'1'}),JSON.stringify(facts)])
   await db.query(`INSERT INTO hz_fop_collected_customer_registrations VALUES('b','100000',$1,'hzkj_member_customer',$2,$3)`,['c-'+id,owner==='allowed'?'u1':'u2',date])
  }
 })
 afterAll(async()=>{if(db){await db.query('ROLLBACK');await db.end()}})
 it.each(['registrations','order_volume','customer_orders','department_receipts','salesperson_receipts'])('%s uses identical bounds across shortcuts and excludes unauthorized facts',async chartId=>{
  const results=[]
  for(const period of periods){
   const q=dashboardAnalyticsQuery({batchId:'b',companyId:'100000',employeeIds:['allowed'],members,start:period.start,end:period.end,chartId,summaryOnly:false,currency:'USD',warehouseCode:'HangZhou',axisPeriods:periods})
   results.push((await db.query(q.sql,q.params)).rows[0].analytics)
  }
  const canonical=(x:any)=>JSON.stringify(x.axisReference.bounds.sort((a:any,b:any)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))
  expect(canonical(results[0])).toEqual(canonical(results[1]));expect(canonical(results[1])).toEqual(canonical(results[2]))
  const metric=chartId==='registrations'?'registrations':chartId==='order_volume'?'orders':'amount'
  const maxima=results[0].axisReference.bounds.filter((b:any)=>b.dimension==='department'&&b.metric===metric)
  expect(maxima.find((b:any)=>b.period==='current').max).toBe(metric==='amount'?'10':'1')
  expect(maxima.find((b:any)=>b.period==='previous').max).toBe(metric==='amount'?'100':chartId==='registrations'?'2':'1')
  expect(maxima.find((b:any)=>b.period==='halfYear').max).toBe(metric==='amount'?'410':chartId==='registrations'?'4':'3')
 })
 it('ranks five stable customer IDs across the selected period with warehouse, date and owner filters',async()=>{
  await db.query('SAVEPOINT customer_trend')
  try {
   for(let i=1;i<=6;i++)for(let n=0;n<i;n++){
    await db.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','fulfillment',$1,$1,$2,'allowed',$3,$4,1,'C','USD')`,[
     `rank-${i}-${n}`,n%2?'2026-11-05':'2026-10-05',JSON.stringify({hzkj_total_amount:'1',hzkj_receipt_status:'1'}),JSON.stringify({customer:{id:`rank${i}`,name:i>4?'Same name':`Customer ${i}`},warehouse:{number:'HangZhou'},scope:{verified:true,companyId:'100000'},sourceOwnershipVerified:true})])
   }
   const options={batchId:'b',companyId:'100000',employeeIds:['allowed'],members,start:'2026-07-01',end:'2026-12-01',chartId:'customer_orders',summaryOnly:false,currency:'USD',warehouseCode:'HangZhou'}
   const q=dashboardAnalyticsQuery(options),result=(await db.query(q.sql,q.params)).rows[0].analytics
   expect(result.customerMonthlyTop?.map((r:any)=>r.customerId)).toEqual(['rank6','rank5','rank4','rank3','rank2'])
   expect(result.customerMonthlyTop[0]).toMatchObject({orderCount:6,months:[{id:'2026-10',orderCount:3},{id:'2026-11',orderCount:3}]})
   expect(result.customerMonthlyTop[1].customerName).toBe('Same name')
   const restricted=dashboardAnalyticsQuery({...options,summaryOnly:true})
   expect((await db.query(restricted.sql,restricted.params)).rows[0].analytics.customerMonthlyTop).toBeUndefined()
  }finally{await db.query('ROLLBACK TO SAVEPOINT customer_trend')}
 })

})
