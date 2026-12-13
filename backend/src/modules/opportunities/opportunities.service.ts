import { readCrmOwnership, matchCrmOwners } from '../users/crm-ownership'
import { ConflictException, BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { DataSource, EntityManager } from 'typeorm'
import { randomUUID } from 'crypto'
import { User } from '../users/user.entity'
import { readBusinessOwners } from '../users/business-data-access'
import { normalizeShippingCountry } from '../fop-data/shipping-country'
import {customerCountry,customerCountrySql} from './customer-country'
import { opportunityOrderBy, applyFollowUp, assertVersion, canWrite, exportWorkbook, FIELD_COLUMNS, opportunityOptions, validateFields, validateFollowUp, validateQuery } from './opportunity-rules'

type Scope={actor:User;ids:string[];workspaces:string[];signature:string}
type Store=DataSource|EntityManager
const effectiveOwner=`CASE WHEN o.customer_id IS NULL THEN o.owner_user_id ELSE customer.owner_user_id END`
const effectiveCountry=`CASE WHEN o.customer_id IS NULL THEN o.country ELSE ${customerCountrySql} END`
const visible=`(${effectiveOwner}=ANY($1::uuid[]) AND (o.customer_id IS NULL OR cr.workspace_owner_id=ANY($2::uuid[])))`
const projection=`o.*,${effectiveOwner} AS owner_user_id,COALESCE(customer.name,o.customer_name) AS customer_name,${effectiveCountry} AS country,
 o.registered_on::text AS registered_on,o.last_followed_on::text AS last_followed_on,
 COALESCE(customer.owner_name,(SELECT NULLIF(e.name,'') FROM organization_employees e WHERE e.account_id=u.id ORDER BY e.archived_at NULLS FIRST,e.created_at DESC,e.id LIMIT 1),u.username) AS owner_name,
 CASE WHEN l.owner_user_id=ANY($1::uuid[]) THEN l.brand_name ELSE NULL END AS source_lead_name,CASE WHEN l.owner_user_id=ANY($1::uuid[]) THEN o.source_lead_id ELSE NULL END AS source_lead_id,customer.number AS customer_number,customer.source_id AS fop_customer_id,
 customer.captured_at AS customer_synced_at,customer.stores AS customer_stores,customer.source_owner_name AS customer_source_owner,
 CASE WHEN o.customer_id IS NULL THEN 'unbound' WHEN customer.owner_user_id IS NULL THEN 'unavailable' ELSE 'bound' END AS customer_binding_status`
const joins=`FROM local_opportunities o LEFT JOIN crm_customer_directory customer ON customer.id=o.customer_id
 LEFT JOIN crm_customer_refs cr ON cr.id=o.customer_id JOIN users u ON u.id=o.owner_user_id LEFT JOIN leads l ON l.id=o.source_lead_id`
function camelRow(row:Record<string,any>):Record<string,any> {
  return Object.fromEntries(Object.entries(row).map(([key,value])=>[key.replace(/_([a-z])/g,(_,c:string)=>c.toUpperCase()),value]))
}
@Injectable()
export class OpportunitiesService {
  constructor(private readonly dataSource:DataSource) {}

  private async scope(actorId:string, store:Store=this.dataSource):Promise<Scope> {
    const actor=await store.getRepository(User).findOne({where:{id:actorId}})
    if(!actor || actor.accountDisabled) throw new UnauthorizedException('账号已停用或不存在')
    const {ids}=await readBusinessOwners(store as DataSource,actorId)
    const assigned=await store.query('SELECT DISTINCT owner_user_id FROM organization_employees WHERE account_id=$1 AND archived_at IS NULL',[actorId])
    const workspaces=assigned.map((r:any)=>r.owner_user_id)
    if(actor.role==='admin' && !workspaces.length)workspaces.push(actor.organizationWorkspaceOwnerId||actor.id)
    return {actor,ids,workspaces,signature:JSON.stringify([actor.sessionVersion,actor.role,actor.businessRole,actor.businessDepartmentId,actor.fopTenantId,actor.fopBindingDetails?.organizationId,ids.slice().sort(),workspaces.slice().sort()])}
  }
  private async recheck(actorId:string, previous:Scope, store:Store=this.dataSource) {
    const next=await this.scope(actorId,store)
    if(previous.signature!==next.signature) throw new ForbiddenException('账号权限已变化，请刷新后重试')
  }
  private writable(scope:Scope, ownerId:string) {
    if(!canWrite(scope.actor,ownerId,scope.ids)) throw new ForbiddenException('仅所属业务员或同公司系统管理员可修改商机')
  }
  private dto(row:Record<string,any>, scope:Scope) {
    const item=camelRow(row)
    // Audit foreign keys and deletion markers remain server-owned.
    delete item.deletedAt;delete item.deletedBy;delete item.createdBy;delete item.updatedBy
    item.canEdit=canWrite(scope.actor,item.ownerUserId,scope.ids);item.canDelete=item.canEdit
    return item
  }
  async options(actorId:string) {
    const scope=await this.scope(actorId), result=opportunityOptions()
    const operator=(await readCrmOwnership(this.dataSource,[actorId])).get(actorId)
    await this.recheck(actorId,scope);return {...result,operator}
  }
  private async conditions(scope:Scope,query:Record<string,any>) {
    const directory=await readCrmOwnership(this.dataSource,scope.ids)
    const args:any[]=[scope.ids,scope.workspaces],terms=['o.deleted_at IS NULL',visible]
    const add=(sql:string,value:any)=>{args.push(value);terms.push(sql.replace('?',`$${args.length}`))}
    if(query.ownerId) {if(!scope.ids.includes(query.ownerId)) throw new ForbiddenException('业务员不在当前可见范围');add(`${effectiveOwner} = ?::uuid`,query.ownerId)}
    if(query.department) add(`${effectiveOwner} = ANY(?::uuid[])`,matchCrmOwners(directory,{department:query.department}))
    if(query.search) {
      args.push(`%${query.search.replace(/[\\%_]/g,'\\$&')}%`);const textParam=`$${args.length}`
      args.push(matchCrmOwners(directory,{search:query.search}));const ownerParam=`$${args.length}`
      terms.push(`(COALESCE(customer.name,o.customer_name) ILIKE ${textParam} OR customer.number ILIKE ${textParam} OR o.local_customer_code ILIKE ${textParam} OR o.number ILIKE ${textParam} OR ${effectiveOwner} = ANY(${ownerParam}::uuid[]))`)
    }
    if(query.stage) add('o.stage = ?',query.stage)
    if(query.country) add(`${effectiveCountry} = ?`,query.country)
    if(query.from) add('o.registered_on >= ?::date',query.from)
    if(query.to) add('o.registered_on <= ?::date',query.to)
    return {where:terms.join(' AND '),args,directory}
  }
  async list(actorId:string,input:Record<string,unknown>={}) {
    const scope=await this.scope(actorId),query=validateQuery(input),{where,args,directory}=await this.conditions(scope,query)
    const totals=await this.dataSource.query(`SELECT count(*)::int AS total ${joins} WHERE ${where}`,args)
    const rows=await this.dataSource.query(`SELECT ${projection} ${joins} WHERE ${where} ORDER BY ${opportunityOrderBy(query)} LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,query.pageSize,(query.page-1)*query.pageSize])
    const owners=[...directory.values()].map(row=>({id:row.userId,name:row.ownerName}))
    const result={items:rows.map((r:any)=>({...this.dto(r,scope),departmentName:directory.get(r.owner_user_id)?.departmentName||null})),total:totals[0].total,page:query.page,pageSize:query.pageSize,owners}
    await this.recheck(actorId,scope);return result
  }
  async detail(actorId:string,id:string) {
    const scope=await this.scope(actorId)
    const result=await this.readDetail(this.dataSource,scope,id)
    await this.recheck(actorId,scope);return result
  }
  private async readDetail(store:Store,scope:Scope,id:string) {
    const rows=await store.query(`SELECT ${projection} ${joins} WHERE o.id=$3 AND o.deleted_at IS NULL AND ${visible}`,[scope.ids,scope.workspaces,id])
    if(!rows.length) throw new NotFoundException('商机不存在')
    const history=await store.query(`SELECT f.*,f.followed_on::text AS followed_on,u.username AS created_by_name FROM local_opportunity_follow_ups f JOIN users u ON u.id=f.created_by WHERE f.opportunity_id=$1 ORDER BY f.followed_on DESC,f.created_at DESC,f.id DESC`,[id])
    const bindings=await store.query('SELECT a.created_at,a.reason,coalesce(old.number,old_ref.source_id) AS old_number,coalesce(current.number,new_ref.source_id) AS new_number,u.username AS actor_name FROM crm_customer_binding_audit a LEFT JOIN crm_customer_refs old_ref ON old_ref.id=a.old_customer_id LEFT JOIN crm_customer_refs new_ref ON new_ref.id=a.new_customer_id LEFT JOIN crm_customer_directory old ON old.id=a.old_customer_id LEFT JOIN crm_customer_directory current ON current.id=a.new_customer_id JOIN users u ON u.id=a.actor_id WHERE a.opportunity_id=$1 ORDER BY a.created_at DESC',[id])
    const sources=await store.query(`SELECT DISTINCT l.id,l.brand_name AS name FROM leads l LEFT JOIN crm_opportunity_leads ol ON ol.lead_id=l.id WHERE (ol.opportunity_id=$1 OR l.id=$2) AND l.owner_user_id=ANY($3::uuid[]) ORDER BY l.id`,[id,rows[0].source_lead_id,scope.ids])
    const owner=(await readCrmOwnership(store,[rows[0].owner_user_id])).get(rows[0].owner_user_id)
    return {...this.dto(rows[0],scope),departmentName:owner?.departmentName||null,followUps:history.map(camelRow),bindingHistory:bindings.map(camelRow),sourceLeads:sources}
  }
  private async write<T>(actorId:string, work:(manager:EntityManager,scope:Scope)=>Promise<T>):Promise<T> {
    return this.dataSource.transaction(async manager=>{
      // Account deactivation/role edits cannot pass an in-flight write unnoticed.
      await manager.query('SELECT id FROM users WHERE id=$1 FOR SHARE',[actorId])
      const scope=await this.scope(actorId,manager)
      const result=await work(manager,scope)
      await this.recheck(actorId,scope,manager)
      return result
    })
  }
  private async insert(manager:EntityManager,actorId:string,ownerId:string,fields:Record<string,any>,leadId:string|null=null) {
    const id=randomUUID(),number=`SJ${new Date().toISOString().slice(0,10).replace(/-/g,'')}${id.replace(/-/g,'').toUpperCase()}`
    const keys=Object.keys(fields),values=[id,number,ownerId,leadId,actorId,...keys.map(k=>fields[k])]
    const conflict=leadId?' ON CONFLICT (source_lead_id) WHERE deleted_at IS NULL AND source_lead_id IS NOT NULL DO NOTHING':''
    const inserted=await manager.query(`INSERT INTO local_opportunities (id,number,owner_user_id,source_lead_id,created_by,updated_by${keys.length?','+keys.map(k=>FIELD_COLUMNS[k]).join(','):''}) VALUES ($1,$2,$3,$4,$5,$5${keys.map((_,i)=>`,$${i+6}`).join('')})${conflict} RETURNING id`,values)
    if(inserted.length) return inserted[0].id as string
    const existing=await manager.query('SELECT id FROM local_opportunities WHERE source_lead_id=$1 AND deleted_at IS NULL',[leadId])
    if(!existing.length) throw new NotFoundException('来源商机已变化，请重试')
    return existing[0].id as string
  }
  async create(actorId:string,input:Record<string,unknown>) {
    const fields=validateFields(input,true)
    return this.write(actorId,async(manager,scope)=>{
      this.writable(scope,actorId)
      const id=await this.insert(manager,actorId,actorId,fields)
      return this.readDetail(manager,scope,id)
    })
  }
  async fromLead(actorId:string,leadId:string,input:Record<string,unknown>={}) {
    return this.write(actorId,async(manager,scope)=>{
      // The source row lock serializes generation, including a retry after deletion.
      const leads=await manager.query('SELECT * FROM leads WHERE id=$1 AND owner_user_id=ANY($2::uuid[]) FOR UPDATE',[leadId,scope.ids])
      if(!leads.length) throw new NotFoundException('线索不存在')
      const lead=leads[0];this.writable(scope,lead.owner_user_id)
      const existing=await manager.query('SELECT o.id,o.customer_id FROM local_opportunities o LEFT JOIN crm_opportunity_leads ol ON ol.opportunity_id=o.id WHERE (o.source_lead_id=$1 OR ol.lead_id=$1) AND o.deleted_at IS NULL',[leadId])
      if(existing.length) {
        if((input.customerId&&input.customerId!==existing[0].customer_id)||(input.opportunityId&&input.opportunityId!==existing[0].id))throw new ConflictException('该线索已生成商机，请打开原商机变更客户关联')
        return this.readDetail(manager,scope,existing[0].id)
      }
      if(Object.keys(input).some(key=>!['customerId','opportunityId'].includes(key)))throw new BadRequestException('关联参数不正确')
      if(input.customerId) {
        const customer=await this.customerForWrite(manager,scope,String(input.customerId))
        if(customer.owner_user_id!==lead.owner_user_id)throw new ForbiddenException('线索与客户业务员不同，请先核实归属')
        let id:string
        if(input.opportunityId) {
          const target=await manager.query('SELECT id FROM local_opportunities WHERE id=$1 AND customer_id=$2 AND deleted_at IS NULL FOR UPDATE',[this.uuid(input.opportunityId),customer.id])
          if(!target.length)throw new NotFoundException('所选客户商机不存在');id=target[0].id
        } else id=await this.customerOpportunity(manager,scope,customer)
        await manager.query('INSERT INTO crm_opportunity_leads(lead_id,opportunity_id,created_by) VALUES($1,$2,$3) ON CONFLICT(lead_id) DO UPDATE SET opportunity_id=excluded.opportunity_id,created_by=excluded.created_by,created_at=now()',[leadId,id,actorId])
        return this.readDetail(manager,scope,id)
      }
      if(input.opportunityId)throw new BadRequestException('请先选择客户')
      const options=opportunityOptions(),countryText=(lead.country??'').trim(),english=new Intl.DisplayNames(['en'],{type:'region'})
      const country=normalizeShippingCountry(countryText)??options.countries.find(c=>c.label===countryText || english.of(c.value)?.toLowerCase()===countryText.toLowerCase())?.value??''
      const contacts=await manager.query("SELECT value FROM lead_contacts WHERE lead_id=$1 AND type='whatsapp' ORDER BY is_primary DESC,created_at ASC LIMIT 1",[leadId])
      let storeUrl='';try {storeUrl=validateFields({storeUrl:lead.store_url??''}).storeUrl}catch { /* A legacy free-text link remains available on the source lead. */ }
      const fields=validateFields({customerName:lead.brand_name,mainProducts:lead.category??'',country,city:lead.city??'',storeUrl,whatsapp:contacts[0]?.value??'',currentFollowUp:lead.current_follow_up??'',nextFollowUpPlan:lead.next_follow_up_plan??''},true)
      const id=await this.insert(manager,actorId,lead.owner_user_id,fields,leadId)
      return this.readDetail(manager,scope,id)
    })
  }
  private async locked(manager:EntityManager,scope:Scope,id:string,version:unknown) {
    const reference=await manager.query('SELECT customer_id FROM local_opportunities WHERE id=$1',[id])
    if(reference[0]?.customer_id)await manager.query('SELECT id FROM crm_customer_refs WHERE id=$1 FOR UPDATE',[reference[0].customer_id])
    const rows=await manager.query(`SELECT o.*,${effectiveOwner} AS owner_user_id,o.last_followed_on::text AS last_followed_on ${joins} WHERE o.id=$3 AND o.deleted_at IS NULL AND ${visible} FOR UPDATE OF o`,[scope.ids,scope.workspaces,id])
    if(!rows.length) throw new NotFoundException('商机不存在')
    this.writable(scope,rows[0].owner_user_id);assertVersion(rows[0].version,version)
    return rows[0]
  }
  private async updateFields(manager:EntityManager,id:string,actorId:string,fields:Record<string,any>) {
    const columns:Record<string,string>={...FIELD_COLUMNS,lastFollowedOn:'last_followed_on'},keys=Object.keys(fields)
    const assignments=keys.map((key,i)=>`${columns[key]}=$${i+3}`)
    await manager.query(`UPDATE local_opportunities SET ${[...assignments,'version=version+1','updated_by=$2','updated_at=now()'].join(',')} WHERE id=$1`,[id,actorId,...keys.map(k=>fields[k])])
  }
  async update(actorId:string,id:string,input:Record<string,unknown>) {
    if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('资料格式不正确')
    const {version,...body}=input,fields=validateFields(body)
    return this.write(actorId,async(manager,scope)=>{
      const row=await this.locked(manager,scope,id,version)
      if(row.customer_id){delete fields.customerName;delete fields.country}
      await this.updateFields(manager,id,actorId,fields)
      return this.readDetail(manager,scope,id)
    })
  }
  async addFollowUp(actorId:string,id:string,input:Record<string,unknown>) {
    if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('跟进格式不正确')
    const {version,...body}=input,follow=validateFollowUp(body)
    return this.write(actorId,async(manager,scope)=>{
      const row=await this.locked(manager,scope,id,version)
      await manager.query(`INSERT INTO local_opportunity_follow_ups (id,opportunity_id,created_by,followed_on,stage,daily_volume,monthly_amount,current_follow_up,next_follow_up_plan,problem_feedback) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),id,actorId,follow.followedOn,follow.stage,follow.dailyVolume,follow.monthlyAmount,follow.currentFollowUp,follow.nextFollowUpPlan,follow.problemFeedback])
      await this.updateFields(manager,id,actorId,applyFollowUp({lastFollowedOn:row.last_followed_on},follow))
      return this.readDetail(manager,scope,id)
    })
  }
  async remove(actorId:string,id:string,version:unknown) {
    return this.write(actorId,async(manager,scope)=>{
      await this.locked(manager,scope,id,version)
      await manager.query('UPDATE local_opportunities SET deleted_at=now(),deleted_by=$2,updated_by=$2,updated_at=now(),version=version+1 WHERE id=$1',[id,actorId])
      return {deleted:true}
    })
  }
  private uuid(value:unknown) {
    if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new BadRequestException('客户或商机编号格式不正确')
    return value
  }
  async customers(actorId:string,input:Record<string,unknown>={}) {
    const scope=await this.scope(actorId),search=String(input.search??'').trim().slice(0,160)
    const page=Math.max(1,Math.min(100000,Number(input.page)||1)),args:any[]=[scope.ids,scope.workspaces,scope.actor.role==='admin',`%${search.replace(/[\\%_]/g,'\\$&')}%`]
    const where=`c.workspace_owner_id=ANY($2::uuid[]) AND (c.owner_user_id=ANY($1::uuid[]) OR $3::boolean) AND (coalesce(c.name,'') ILIKE $4 OR coalesce(c.number,'') ILIKE $4 OR c.source_id=$5)`
    args.push(search)
    const items=await this.dataSource.query(`SELECT c.*,(SELECT count(*)::int FROM local_opportunities o WHERE o.customer_id=c.id AND o.deleted_at IS NULL) AS opportunity_count,(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'localCustomerCode',o.local_customer_code,'stage',o.stage) ORDER BY o.created_at DESC),'[]'::jsonb) FROM local_opportunities o WHERE o.customer_id=c.id AND o.deleted_at IS NULL) AS opportunities FROM crm_customer_directory c WHERE ${where} ORDER BY c.name,c.id LIMIT 30 OFFSET $6`,[...args,(Math.floor(page)-1)*30])
    const [total]=await this.dataSource.query(`SELECT count(*)::int AS total FROM crm_customer_directory c WHERE ${where}`,args)
    await this.recheck(actorId,scope)
    return {items:items.map((r:any)=>({...camelRow(r),canBind:!!r.owner_user_id&&canWrite(scope.actor,r.owner_user_id,scope.ids)})),total:total.total,page:Math.floor(page),pageSize:30}
  }
  async customer(actorId:string,id:string) {
    this.uuid(id)
    const scope=await this.scope(actorId)
    const [row]=await this.dataSource.query(`SELECT c.* FROM crm_customer_directory c WHERE c.id=$1 AND c.workspace_owner_id=ANY($2::uuid[]) AND (c.owner_user_id=ANY($3::uuid[]) OR $4::boolean)`,[id,scope.workspaces,scope.ids,scope.actor.role==='admin'])
    await this.recheck(actorId,scope)
    if(!row)throw new NotFoundException('客户不存在或无权查看')
    return camelRow(row)
  }
  /** Resolve only explicit CRM links; a lead name is never a customer identity. */
  async customersForLeads(actorId:string,input:Record<string,unknown>={}) {
    const ids=typeof input.leadIds==='string'?[...new Set(input.leadIds.split(',').filter(Boolean))]:[]
    if(ids.length>100)throw new BadRequestException('每次最多查询100条线索')
    ids.forEach(id=>this.uuid(id))
    const scope=await this.scope(actorId)
    const rows=ids.length?await this.dataSource.query(`SELECT DISTINCT l.id AS lead_id,c.* FROM leads l
      JOIN local_opportunities o ON (o.source_lead_id=l.id OR EXISTS(SELECT 1 FROM crm_opportunity_leads ol WHERE ol.lead_id=l.id AND ol.opportunity_id=o.id))
      JOIN crm_customer_directory c ON c.id=o.customer_id
      WHERE l.id=ANY($1::uuid[]) AND l.owner_user_id=ANY($2::uuid[]) AND o.deleted_at IS NULL
      AND c.workspace_owner_id=ANY($3::uuid[]) AND (c.owner_user_id=ANY($2::uuid[]) OR $4::boolean)`,[ids,scope.ids,scope.workspaces,scope.actor.role==='admin']):[]
    const grouped=new Map<string,Record<string,any>[]>()
    for(const {lead_id,...customer} of rows){const list=grouped.get(lead_id)??[];list.push(customer);grouped.set(lead_id,list)}
    await this.recheck(actorId,scope)
    // Legacy ambiguous links remain unresolved rather than showing an arbitrary customer's data.
    return {items:[...grouped].filter(([,customers])=>customers.length===1).map(([leadId,customers])=>({leadId,customer:camelRow(customers[0])}))}
  }
  private async customerForWrite(manager:EntityManager,scope:Scope,id:string) {
    this.uuid(id)
    await manager.query('SELECT id FROM crm_customer_refs WHERE id=$1 FOR UPDATE',[id])
    const [customer]=await manager.query('SELECT * FROM crm_customer_directory WHERE id=$1 AND workspace_owner_id=ANY($2::uuid[]) AND owner_user_id=ANY($3::uuid[])',[id,scope.workspaces,scope.ids])
    if(!customer)throw new NotFoundException('客户不存在或业务员归属未绑定')
    this.writable(scope,customer.owner_user_id)
    if(['0','false'].includes(customer.enabled))throw new BadRequestException('客户已停用，请先在 FOP 核实')
    return customer
  }
  private async customerOpportunity(manager:EntityManager,scope:Scope,customer:Record<string,any>) {
    const existing=await manager.query('SELECT id FROM local_opportunities WHERE customer_id=$1 AND deleted_at IS NULL ORDER BY created_at,id LIMIT 1',[customer.id])
    if(existing.length)return existing[0].id as string
    const id=await this.insert(manager,scope.actor.id,customer.owner_user_id,validateFields({customerName:customer.name,country:customerCountry(customer.country_code,customer.country_name)},true))
    await manager.query('UPDATE local_opportunities SET customer_id=$2 WHERE id=$1',[id,customer.id])
    await manager.query("INSERT INTO crm_customer_binding_audit(opportunity_id,new_customer_id,actor_id,reason) VALUES($1,$2,$3,'由客户档案创建商机')",[id,customer.id,scope.actor.id])
    return id
  }
  async fromCustomer(actorId:string,customerId:string) {
    return this.write(actorId,async(manager,scope)=>{
      const customer=await this.customerForWrite(manager,scope,customerId)
      return this.readDetail(manager,scope,await this.customerOpportunity(manager,scope,customer))
    })
  }
  async bindCustomer(actorId:string,id:string,input:Record<string,unknown>) {
    if(!input||Object.keys(input).some(k=>!['customerId','version','reason','storeId'].includes(k)))throw new BadRequestException('绑定参数不正确')
    const customerId=this.uuid(input.customerId),reason=String(input.reason??'').trim()
    if(!reason||reason.length>500)throw new BadRequestException('请填写绑定或改绑原因（500字内）')
    return this.write(actorId,async(manager,scope)=>{
      // Customer rebinding is infrequent; serialize swaps before taking customer row locks.
      await manager.query("SELECT pg_advisory_xact_lock(hashtextextended('crm-customer-binding',0))")
      // Stable customer lock also serializes customer initialization.
      const [original]=await manager.query('SELECT customer_id FROM local_opportunities WHERE id=$1',[id])
      const references=[...new Set([customerId,original?.customer_id].filter(Boolean))].sort()
      await manager.query('SELECT id FROM crm_customer_refs WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[references])
      const customer=await this.customerForWrite(manager,scope,customerId)
      const row=await this.locked(manager,scope,id,input.version)
      if(row.owner_user_id!==customer.owner_user_id)throw new ForbiddenException('商机与客户业务员不同，请先核实归属')
      const storeId=input.storeId==null||input.storeId===''?null:String(input.storeId)
      if(storeId&&!customer.stores.some((s:any)=>String(s.hzkj_shop_id)===storeId))throw new BadRequestException('店铺不属于所选客户')
      await manager.query('UPDATE local_opportunities SET customer_id=$2,customer_store_id=$3,version=version+1,updated_by=$4,updated_at=now() WHERE id=$1',[id,customer.id,storeId,actorId])
      await manager.query('INSERT INTO crm_customer_binding_audit(opportunity_id,old_customer_id,new_customer_id,actor_id,reason) VALUES($1,$2,$3,$4,$5)',[id,row.customer_id,customer.id,actorId,reason])
      return this.readDetail(manager,scope,id)
    })
  }
  async export(actorId:string,input:Record<string,unknown>={}) {
    const scope=await this.scope(actorId),query=validateQuery(input),{where,args}=await this.conditions(scope,query)
    const rows=await this.dataSource.query(`SELECT ${projection} ${joins} WHERE ${where} ORDER BY ${opportunityOrderBy(query)} LIMIT 10001`,args)
    if(rows.length>10000) throw new BadRequestException('导出最多10000条，请缩小查询范围')
    const result=await exportWorkbook(rows.map((r:any)=>this.dto(r,scope)))
    await this.recheck(actorId,scope);return result
  }
}
