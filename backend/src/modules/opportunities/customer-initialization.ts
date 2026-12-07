import {randomUUID} from 'crypto'
import {DataSource,EntityManager} from 'typeorm'
import {customerCountry} from './customer-country'

/** Called only by the admin CLI, never by a page read or an upstream customer write. */
export async function initializeCustomerOpportunities(db:DataSource|EntityManager,actorId:string,workspaces:string[],apply=false) {
 const result={total:0,planned:0,created:0,existing:0,skipped:[] as {sourceId:string;number:string;name:string;reason:string}[]}
 const customers=await db.query('SELECT * FROM crm_customer_directory WHERE workspace_owner_id=ANY($1::uuid[]) ORDER BY source_id',[workspaces])
 result.total=customers.length
 for(const candidate of customers) {
  await db.transaction(async manager=>{
   // Serializes initialization, lead conversion and manual customer creation.
   await manager.query('SELECT id FROM crm_customer_refs WHERE id=$1 FOR UPDATE',[candidate.id])
   const [customer]=await manager.query('SELECT * FROM crm_customer_directory WHERE id=$1',[candidate.id])
   if(!customer?.owner_user_id || !customer.name?.trim()) {
    result.skipped.push({sourceId:candidate.source_id,number:candidate.number,name:candidate.name,reason:!customer?'客户档案已移出当前同步范围':!customer.source_owner_user_id?'客户业务员为空':!customer.owner_user_id?'业务员未绑定可用本地账号':'客户名称为空'});return
   }
   const existing=await manager.query(`SELECT i.opportunity_id AS id FROM crm_customer_initializations i JOIN local_opportunities o ON o.id=i.opportunity_id AND o.customer_id=i.customer_id WHERE i.customer_id=$1 UNION ALL SELECT id FROM local_opportunities WHERE customer_id=$1 AND deleted_at IS NULL LIMIT 1`,[customer.id])
   if(existing.length){result.existing++;return}
   result.planned++;if(!apply)return
   const id=randomUUID(),number=`SJ${new Date().toISOString().slice(0,10).replace(/-/g,'')}${id.replace(/-/g,'').toUpperCase()}`
   await manager.query(`INSERT INTO local_opportunities(id,number,owner_user_id,customer_id,customer_name,country,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7)`,[id,number,customer.owner_user_id,customer.id,customer.name,customerCountry(customer.country_code,customer.country_name),actorId])
   await manager.query('INSERT INTO crm_customer_initializations(customer_id,opportunity_id) VALUES($1,$2) ON CONFLICT(customer_id) DO UPDATE SET opportunity_id=excluded.opportunity_id,created_at=now()',[customer.id,id])
   await manager.query("INSERT INTO crm_customer_binding_audit(opportunity_id,new_customer_id,actor_id,reason) VALUES($1,$2,$3,'已同步客户初始化')",[id,customer.id,actorId])
   result.created++
  })
 }
 return result
}
