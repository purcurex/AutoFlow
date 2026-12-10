import { KingdeeNativeApprovalAdapter } from './fop-kingdee.approval'

const identity = { tenantId: 'hyperzone.test', userId: '123' }
const scope: any = { actorAccountId: 'account', business: { role: 'admin' }, employeeFilter: { employeeIds: ['88'], version: 'scope1' } }
const order = { id: '1001', billno: 'TO261028036138', billstatus: 'B', hzkj_orderstatus: '2', hzkj_receipt_status: '1', hzkj_use_status: '1', hzkj_billtype: { number: 'hzkj_orders_BT' }, hzkj_org: { id: '100000' }, hzkj_operator: { id: '88' } }
function setup(change: any = {}) {
  const current = { ...order, modifytime: '2026-11-16 10:00:00', hzkj_orders_billentry: [], ...change }
  const call = jest.fn(async (key: string, _body?: unknown, _mutate?: boolean, _key?: string): Promise<any> => {
    if (key === 'FOP_KINGDEE_ANALYTICS_PERMISSIONS_URL') return { subject: identity, grants: { orders: ['100000'] }, approvalActions: ['review'] }
    if (key === 'FOP_APPROVAL_ORDER_LIST_URL') return { totalCount: 1, rows: [{ ...current, org_id: current.hzkj_org.id }] }
    if (key === 'FOP_KINGDEE_ORDER_DETAIL_URL') return { totalCount: 1, rows: [{ ...current, modifytime: '2026-11-16 10:00:00' }] }
    if (key === 'FOP_KINGDEE_FULFILLMENT_AUDIT_URL') { current.billstatus = 'C'; return { successCount: '1', failCount: '0', totalCount: '1', result: [{ id: '1001', number: order.billno, billStatus: true, errors: [] }] } }
    throw Error(key)
  })
  return { adapter: new KingdeeNativeApprovalAdapter(['100000'], 'hyperzone.test', call), call, current }
}
describe('published Kingdee approval APIs', () => {
  it('reads exactly one source order by ID', async () => {
    const { adapter, call } = setup()
    const ctx = await adapter.context(identity, scope, 'review', '1001')
    expect(ctx.targets[0]).toMatchObject({ status: 'B', eligible: true, id: '1001' })
    expect(call.mock.calls.find(c => c[0] === 'FOP_APPROVAL_ORDER_LIST_URL')?.[1]).toEqual({ data: { org_number: 'hyperzone.test', id: ['1001'] }, pageNo: 1, pageSize: 1 })
  })
  it.each([{ billstatus: 'A' }, { hzkj_receipt_status: '0' }, { hzkj_orderstatus: '1' }])('blocks ineligible source facts %j', async change => {
    expect((await setup(change).adapter.context(identity, scope, 'review', '1001')).targets[0].eligible).toBe(false)
  })
  it.each([{ id: '1002' }, { hzkj_operator: { id: '99' } }, { hzkj_org: { id: '200000' } }])('rejects foreign data %j', async change => {
    await expect(setup(change).adapter.context(identity, scope, 'review', '1001')).rejects.toThrow()
  })
  it('uses standard audit and requires matching receipt plus C readback', async () => {
    const { adapter, call } = setup()
    const t = (await adapter.context(identity, scope, 'review', '1001')).targets[0]
    const command = { ...t, operation: 'audit' as const, idempotencyKey: 'a'.repeat(64), requestId: 'request', actorAccountId: 'account', currentScope: scope }
    expect((await adapter.approve(identity, command)).status).toBe('approved')
    expect(call.mock.calls.find(c => c[0] === 'FOP_KINGDEE_FULFILLMENT_AUDIT_URL')).toEqual(['FOP_KINGDEE_FULFILLMENT_AUDIT_URL', { data: { billno: order.billno, org_number: 'hyperzone.test' } }, true, 'a'.repeat(64)])
  })
  it('blocks a changed state before writing', async () => {
    const { adapter, call, current } = setup()
    const t = (await adapter.context(identity, scope, 'review', '1001')).targets[0]
    current.hzkj_receipt_status = '0'
    const r = await adapter.approve(identity, { ...t, operation: 'audit', idempotencyKey: 'a'.repeat(64), requestId: 'r', actorAccountId: 'account', currentScope: scope })
    expect(r.status).toBe('blocked'); expect(call.mock.calls.some(c => c[0].includes('AUDIT_URL'))).toBe(false)
  })
})

  it('returns the FOP validation reason from a failed standard receipt', async () => {
    const { adapter, call } = setup()
    const original = call.getMockImplementation()!
    call.mockImplementation(async (key, ...args) => key === 'FOP_KINGDEE_FULFILLMENT_AUDIT_URL' ? { operationStatus: false, operationMessage: '地址校验未通过', failCount: '1', successCount: '0', totalCount: '1', result: [{ id: '1001', number: order.billno, billStatus: false, errors: [] }] } : original(key, ...args))
    const t = (await adapter.context(identity, scope, 'review', '1001')).targets[0]
    expect(await adapter.approve(identity, { ...t, operation: 'audit', idempotencyKey: 'b'.repeat(64), requestId: 'request', actorAccountId: 'account', currentScope: scope })).toMatchObject({ status: 'failed', message: '地址校验未通过' })
  })
it('supports sample-order review with the same realtime scope and audit gates',async()=>{
 const {adapter}=setup({hzkj_billtype:{number:'hzkj_orders_BT_Sample'}})
 expect((await adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(true)
 await expect(setup({hzkj_billtype:{number:'stock'}}).adapter.context(identity,scope,'review','1001')).rejects.toThrow()
 expect((await setup({hzkj_billtype:{number:'hzkj_orders_BT_Sample'},hzkj_receipt_status:'0'}).adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(false)
})
it('allows an explicitly zero sample without a receipt but never treats missing amount as zero',async()=>{
 const sample={hzkj_billtype:{number:'hzkj_orders_BT_Sample'},hzkj_receipt_status:'0'}
 expect((await setup({...sample,hzkj_total_amount:'0.00'}).adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(true)
 expect((await setup(sample).adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(false)
})
it('rejects allocation preflight before making any API call',async()=>{
 const {adapter,call}=setup()
 await expect(adapter.context(identity,scope,'allocation_review' as any,'1001')).rejects.toThrow()
 expect(call).not.toHaveBeenCalled()
})

it.each([
 {role:'salesperson',employeeId:'88',allowed:['88'],owner:'88',ok:true},
 {role:'salesperson',employeeId:'88',allowed:['88','99'],owner:'99',ok:false},
 {role:'department_manager',employeeId:'77',allowed:['88','99'],owner:'99',ok:true},
 {role:'department_manager',employeeId:'77',allowed:['88'],owner:'99',ok:false},
 {role:'department_manager',employeeId:'77',allowed:null,owner:'99',ok:false},
 {role:'admin',employeeId:null,allowed:null,owner:'99',ok:true},
])('enforces role owner boundaries %j',async row=>{
 const {adapter}=setup({hzkj_operator:{id:row.owner}})
 const currentScope:any={...scope,business:{role:row.role,employeeId:row.employeeId,departmentId:'d1'},employeeFilter:{employeeIds:row.allowed,version:'scope'}}
 const task=adapter.context(identity,currentScope,'review','1001')
 if(row.ok)expect((await task).targets[0].eligible).toBe(true);else await expect(task).rejects.toThrow()
})
it.each([undefined, []])('uses order visibility without a separate audit grant %j',async approvalActions=>{
 const {adapter,call}=setup();const original=call.getMockImplementation()!
 call.mockImplementation(async(key,...args)=>key==='FOP_KINGDEE_ANALYTICS_PERMISSIONS_URL'?{subject:identity,grants:{orders:['100000']},approvalActions}:original(key,...args))
 expect((await adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(true)
 expect(call.mock.calls.some(c=>c[2]===true)).toBe(false)
})

it('allows company admin to approve an unassigned order but rejects unassigned employee access',async()=>{
 const {adapter}=setup({hzkj_operator:{id:''}})
 expect((await adapter.context(identity,{...scope,employeeFilter:{employeeIds:null,version:'all'}},'review','1001')).targets[0].eligible).toBe(true)
 await expect(adapter.context(identity,{...scope,business:{role:'salesperson',employeeId:'88',departmentId:'d'}},'review','1001')).rejects.toThrow()
})
it.each([{hzkj_total_amount:1},{hzkj_total_amount:null},{hzkj_total_amount:''},{hzkj_total_amount:0,billstatus:'A'},{hzkj_total_amount:0,hzkj_use_status:'0'},{hzkj_total_amount:0,hzkj_orderstatus:'1'}])('does not bypass other sample approval gates %j',async change=>{
 const {adapter}=setup({hzkj_billtype:{number:'hzkj_orders_BT_Sample'},hzkj_receipt_status:'0',...change})
 expect((await adapter.context(identity,scope,'review','1001')).targets[0].eligible).toBe(false)
})
