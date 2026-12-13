import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { opportunityPayload,opportunityError } from '@/api/opportunities'
import { invalidateSession } from '@/utils/session'
const api = vi.hoisted(() => ({ options: vi.fn(), list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), followUp: vi.fn(), remove: vi.fn(), export: vi.fn(), fromLead: vi.fn(),customers:vi.fn(),bindCustomer:vi.fn(),fromCustomer:vi.fn() }))
vi.mock('@/api/opportunities', async importOriginal => ({ ...await importOriginal<any>(), opportunitiesApi: api }))
vi.mock('@/mocks/crm', () => ({ crmMockOpportunitiesApi: api, isCrmMockId: () => false }))
vi.mock('@/components/layout', () => ({ AppLayout: { template: '<main><slot /></main>' } }))
const options = { operator:{userId:'current',ownerName:'王明',departmentName:'业务一部'}, stages: [{ value: 'first', label: '初步接触' }, { value: 'negotiation', label: '洽谈中' }], dailyVolumes: [{ value: 'ten', label: '1-10' }, { value: 'twenty', label: '11-20' }, { value: 'fifty', label: '20-50' }, { value: 'more', label: '50以上' }], countries: [{ value: 'US', label: '美国' }], currency: 'USD' }
const row = { id: 'o1', number: 'SJ001', customerName: '客户甲', ownerName: '业务员甲', ownerUserId: 'u1', status: 'draft', stage: 'first', dailyVolume: 'ten', monthlyAmount: null, currency: 'USD', country: 'US', registeredOn: '2026-11-18', version: 2, canEdit: true, canDelete: true, followUps: [] }
async function setup(kind: 'list' | 'detail' | 'button', path = '/opportunities') {
 const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
 await router.push(path)
 const module = kind === 'list' ? await import('@/views/autoflow/OpportunitiesView.vue') : kind === 'detail' ? await import('@/views/autoflow/OpportunityDetailView.vue') : await import('@/components/opportunities/GenerateOpportunityButton.vue')
 const wrapper = mount(module.default, { props: kind === 'button' ? { leadId: 'lead1' } : {}, global: { plugins: [router] } })
 await flushPromises(); return { wrapper, router }
}
beforeEach(() => { vi.clearAllMocks(); api.customers.mockResolvedValue({items:[],total:0,page:1,pageSize:30}); api.options.mockResolvedValue(options); api.list.mockResolvedValue({ items: [row], total: 1, page: 1, pageSize: 20, owners: [{ id: 'u1', name: '业务员甲' }] }); api.get.mockResolvedValue(row) })
it.each(['list','detail'] as const)('shows FOP customer code with an accessible bound mark in %s',async(kind)=>{
 const bound={...row,number:'SJ20261207LEGACY',customerId:'c1',customerNumber:'HZ000539',localCustomerCode:'SJ000001',customerBindingStatus:'bound'}
 api.get.mockResolvedValue(bound);api.list.mockResolvedValue({items:[bound],total:1,owners:[]})
 const {wrapper:w}=await setup(kind,kind==='detail'?'/opportunities/o1':'/opportunities')
 expect(w.get('[data-test="customer-code"]').text()).toContain('HZ000539')
 expect(w.get('[aria-label="已绑定 FOP 客户"]').text()).toBe('✓')
 expect(w.text()).not.toContain('SJ20261207LEGACY');w.unmount()
})
it('shows the persisted local code without a bound mark before binding',async()=>{
 api.get.mockResolvedValue({...row,number:'SJ20261207LEGACY',localCustomerCode:'SJ000493',customerBindingStatus:'unbound'})
 const {wrapper:w}=await setup('detail','/opportunities/o1')
 expect(w.get('[data-test="customer-code"]').text()).toContain('SJ000493')
 expect(w.find('[aria-label="已绑定 FOP 客户"]').exists()).toBe(false)
 expect(w.text()).not.toContain('SJ20261207LEGACY');w.unmount()
})
describe('opportunity workflows', () => {
 it('explains an existing lead conversion without misreporting it as a stale form',()=>{expect(opportunityError({statusCode:409,message:'该线索已生成商机，请打开原商机变更客户关联'})).toBe('该线索已生成商机，请打开原商机变更客户关联')})
 it('preserves empty optional text as strings while keeping unknown amounts null', () => { expect(opportunityPayload({ customerName: ' 客户甲 ', monthlyAmount: '', mainProducts: null, city: null, businessScope: null, whatsapp: null, storeUrl: null, currentFollowUp: null, nextFollowUpPlan: null, problemFeedback: null } as any)).toEqual(expect.objectContaining({ customerName: '客户甲', monthlyAmount: null, mainProducts: '', city: '', businessScope: '', whatsapp: '', storeUrl: '', currentFollowUp: '', nextFollowUpPlan: '', problemFeedback: '' })) })
 it('automatically queries changed filters and passes the same filters to export', async () => {
  const { wrapper: w } = await setup('list'); await w.get('select[aria-label="商机阶段"]').setValue('negotiation'); await flushPromises(); expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'negotiation', page: 1 }));
  api.export.mockRejectedValue(new Error('导出测试')); await w.get('[data-test="export"]').trigger('click'); await flushPromises(); expect(api.export).toHaveBeenCalledWith(expect.objectContaining({ stage: 'negotiation' })); w.unmount()
 })
 it('does not show a false zero count after failed loading', async () => { api.list.mockRejectedValue(new Error('查询失败')); const { wrapper: w } = await setup('list'); expect(w.get('[role="alert"]').text()).toContain('查询失败'); expect(w.text()).not.toContain('共 0'); expect(w.text()).not.toContain('暂无商机'); w.unmount() })
 it('saves a name-only draft without inventing a zero amount', async () => { api.create.mockResolvedValue(row); const { wrapper: w, router } = await setup('detail', '/opportunities/new'); await w.get('[name="customerName"]').setValue('客户甲'); await w.get('form[data-test="opportunity-form"]').trigger('submit'); await flushPromises(); expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ customerName: '客户甲', monthlyAmount: null })); expect(router.currentRoute.value.path).toBe('/opportunities/o1'); w.unmount() })
 it('retains edited values and explicitly reports a version conflict', async () => { api.update.mockRejectedValue({ statusCode: 409 }); const { wrapper: w } = await setup('detail', '/opportunities/o1'); await w.get('[name="customerName"]').setValue('修改客户'); await w.get('form[data-test="opportunity-form"]').trigger('submit'); await flushPromises(); expect(w.get('[role="alert"]').text()).toContain('其他操作更新'); expect((w.get('[name="customerName"]').element as HTMLInputElement).value).toBe('修改客户'); expect(api.update).toHaveBeenCalledWith('o1', expect.objectContaining({ version: 2 })); w.unmount() })
 it('appends a follow-up and displays returned history', async () => { api.followUp.mockResolvedValue({ ...row, version: 3, followUps: [{ id: 'f1', followedOn: '2026-11-18', stage: 'first', dailyVolume: 'ten', monthlyAmount: '20.00', currentFollowUp: '已联系客户', nextFollowUpPlan: '发送样品', problemFeedback: '', createdAt: '' }] }); const { wrapper: w } = await setup('detail', '/opportunities/o1'); await w.get('[data-test="add-follow-up"]').trigger('click'); await w.get('[name="followedOn"]').setValue('2026-11-18'); await w.get('[name="followMonthlyAmount"]').setValue('20'); await w.get('[name="followCurrent"]').setValue('已联系客户'); await w.get('[name="followNext"]').setValue('发送样品'); await w.get('form[data-test="follow-up-form"]').trigger('submit'); await flushPromises(); expect(api.followUp).toHaveBeenCalledWith('o1', expect.objectContaining({ version: 2, monthlyAmount: '20', currentFollowUp: '已联系客户' })); expect(w.get('[data-test="history"]').text()).toContain('已联系客户'); w.unmount() })
 it('keeps unsaved customer edits and requires saving before opening follow-up', async () => {
  api.update.mockResolvedValue({ ...row, customerName: '修改客户', version: 3 })
  const { wrapper: w } = await setup('detail', '/opportunities/o1')
  await w.get('[name="customerName"]').setValue('修改客户')
  await w.get('[data-test="add-follow-up"]').trigger('click')
  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(w.get('[role="alert"]').text()).toContain('请先保存商机')
  expect((w.get('[name="customerName"]').element as HTMLInputElement).value).toBe('修改客户')
  expect(api.update).not.toHaveBeenCalled()
  expect(api.followUp).not.toHaveBeenCalled()
  await w.get('form[data-test="opportunity-form"]').trigger('submit'); await flushPromises()
  await w.get('[data-test="add-follow-up"]').trigger('click')
  expect(w.get('[role="dialog"]').text()).toContain('修改客户')
  w.unmount()
 })
 it('hides mutation controls and disables fields for read-only records', async () => { api.get.mockResolvedValue({ ...row, canEdit: false, canDelete: false }); const { wrapper: w } = await setup('detail', '/opportunities/o1'); expect(w.find('[data-test="add-follow-up"]').exists()).toBe(false); expect(w.findAll('button').some(b => /删除商机|保存商机/.test(b.text()))).toBe(false); expect(w.get('fieldset').attributes('disabled')).toBeDefined(); w.unmount() })
 it('requires deletion confirmation and sends the current version', async () => { api.remove.mockResolvedValue(undefined); const { wrapper: w, router } = await setup('detail', '/opportunities/o1'); await w.findAll('button').find(b => b.text() === '删除商机')!.trigger('click'); expect(api.remove).not.toHaveBeenCalled(); await w.get('[role="dialog"]').findAll('button').find(b => b.text() === '确认删除')!.trigger('click'); await flushPromises(); expect(api.remove).toHaveBeenCalledWith('o1', 2); expect(router.currentRoute.value.path).toBe('/opportunities'); w.unmount() })
 it('prevents repeated saves while a create request is pending', async () => { let resolve!: (v: unknown) => void; api.create.mockReturnValue(new Promise(r => resolve = r)); const { wrapper: w } = await setup('detail', '/opportunities/new'); await w.get('[name="customerName"]').setValue('客户甲'); await w.get('form[data-test="opportunity-form"]').trigger('submit'); await w.get('form[data-test="opportunity-form"]').trigger('submit'); expect(api.create).toHaveBeenCalledTimes(1); resolve(row); await flushPromises(); w.unmount() })
 it('clears sensitive data on session reset and discards an old list response', async () => { const { wrapper: w } = await setup('list'); let resolve!: (v: unknown) => void; api.list.mockReturnValue(new Promise(r => resolve = r)); await w.get('select[aria-label="商机阶段"]').setValue('negotiation'); invalidateSession(); resolve({ items: [row], total: 1, owners: [] }); await flushPromises(); expect(w.text()).not.toContain('客户甲'); w.unmount() })
 it('generates from a lead with duplicate-click protection and opens the result', async () => { let resolve!: (v: unknown) => void; api.fromLead.mockReturnValue(new Promise(r => resolve = r)); const { wrapper: w, router } = await setup('button'); await w.get('button').trigger('click'); await flushPromises(); expect(api.fromLead).not.toHaveBeenCalled(); await w.findAll('button').find(b=>b.text()==='暂不绑定，生成商机')!.trigger('click'); await w.get('button').trigger('click'); expect(api.fromLead).toHaveBeenCalledTimes(1); expect(api.fromLead).toHaveBeenCalledWith('lead1',{}); resolve(row); await flushPromises(); expect(router.currentRoute.value.path).toBe('/opportunities/o1'); w.unmount() })
})

it('resets the page on date sorting and exports in the selected order',async()=>{
 api.list.mockResolvedValue({items:[row],total:41,page:1,pageSize:20,owners:[]})
 const {wrapper:w}=await setup('list')
 await w.findAll('button').find(b=>b.text()==='下一页')!.trigger('click');await flushPromises()
 expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({page:2}))
 await w.get('button[aria-label="最后跟进日期：按时间升序排列"]').trigger('click');await flushPromises()
 expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({page:1,sortBy:'lastFollowedOn',sortDirection:'asc'}))
 await w.get('button[aria-label="最后跟进日期：按时间降序排列"]').trigger('click');await flushPromises()
 api.export.mockRejectedValue(new Error('test'));await w.get('[data-test="export"]').trigger('click');await flushPromises()
 expect(api.export).toHaveBeenLastCalledWith(expect.objectContaining({sortBy:'lastFollowedOn',sortDirection:'desc'}))
 expect(api.export.mock.calls.at(-1)![0]).not.toHaveProperty('page')
 w.unmount()
})

it('requires an explicit customer selection before converting a lead, then reuses its existing opportunity',async()=>{
 api.customers.mockResolvedValue({items:[{id:'c1',name:'客户甲',number:'KH1',canBind:true,ownerName:'业务员甲',opportunityCount:1,opportunities:[{id:'o1',number:'SJ001'}],stores:[]}],total:1,page:1,pageSize:30})
 api.fromLead.mockResolvedValue(row)
 const {wrapper:w}=await setup('button');await w.get('button').trigger('click');await flushPromises()
 expect(api.fromLead).not.toHaveBeenCalled()
 await w.get('.customer-choice').trigger('click')
 await w.findAll('button').find(b=>b.text()==='确认关联')!.trigger('click');await flushPromises()
 expect(api.fromLead).toHaveBeenCalledWith('lead1',{customerId:'c1',opportunityId:'o1'});w.unmount()
})
it('shows current customer master identity as read only but keeps follow-up editable',async()=>{
 api.get.mockResolvedValue({...row,customerId:'c1',customerNumber:'KH1',customerBindingStatus:'bound'})
 const {wrapper:w}=await setup('detail','/opportunities/o1')
 expect(w.get('[name="customerName"]').attributes('disabled')).toBeDefined()
 expect(w.get('[name="currentFollowUp"]').attributes('disabled')).toBeUndefined()
 expect(w.text()).toContain('KH1');w.unmount()
})
it('cancels detail-to-detail navigation before changing the address when unsaved changes remain',async()=>{
 const Detail=(await import('@/views/autoflow/OpportunityDetailView.vue')).default
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/opportunities/:id',component:Detail}]})
 await router.push('/opportunities/o1')
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
 const w=mount({template:'<RouterView />'},{global:{plugins:[router]}});await flushPromises()
 await w.get('[name="customerName"]').setValue('Unsaved customer')
 await router.push('/opportunities/o2');await flushPromises()
 expect(router.currentRoute.value.path).toBe('/opportunities/o1')
 expect((w.get('[name="customerName"]').element as HTMLInputElement).value).toBe('Unsaved customer')
 expect(api.get).toHaveBeenCalledTimes(1)
 w.unmount();confirm.mockRestore()
})

it('shows logged in ownership for new opportunities and preserves existing ownership on edit',async()=>{
 const {wrapper}=await setup('detail','/opportunities/new')
 expect((wrapper.get('[aria-label="业务员"]').element as HTMLInputElement).value).toBe('王明')
 expect((wrapper.get('[aria-label="业务部门"]').element as HTMLInputElement).value).toBe('业务一部')
 expect(wrapper.get('[aria-label="业务员"]').attributes('readonly')).toBeDefined();wrapper.unmount()
 const {wrapper:edit}=await setup('detail','/opportunities/o1')
 expect((edit.get('[aria-label="业务员"]').element as HTMLInputElement).value).toBe('业务员甲');edit.unmount()
})

it('replaces salesperson selection with four departments and preserves filters for export',async()=>{
 const {wrapper:w}=await setup('list')
 expect(w.find('select[aria-label="业务员"]').exists()).toBe(false)
 const department=w.get('select[aria-label="业务部门"]')
 expect(department.findAll('option').map(o=>o.text())).toEqual(['营销中心','业务一部','业务二部','业务三部','业务四部'])
 await department.setValue('业务二部');await flushPromises()
 await w.get('input[aria-label="搜索商机"]').setValue('Wendy');await w.get('form').trigger('submit');await flushPromises()
 expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({search:'Wendy',department:'业务二部',page:1}))
 api.export.mockRejectedValue(new Error('test'));await w.get('[data-test="export"]').trigger('click');await flushPromises()
 expect(api.export).toHaveBeenLastCalledWith(expect.objectContaining({search:'Wendy',department:'业务二部'}));w.unmount()
})
