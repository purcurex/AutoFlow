import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import OrderApprovalDialog from '@/components/autoflow/OrderApprovalDialog.vue'
import { previewOrderApproval, submitOrderApproval } from '@/api/fop-approvals'
import { invalidateSession } from '@/utils/session'
vi.mock('@/api/fop-approvals', () => ({ previewOrderApproval: vi.fn(), submitOrderApproval: vi.fn() }))
const item = { orderId: 'o', orderNumber: 'SO-1', version: 'a'.repeat(64), eligible: true, documents: [{ id: 'd', number: 'AO261028000404', status: 'B', eligible: true, reason: null }] }
function setup(queue: 'review' | 'allocation_review' = 'review') { return mount(OrderApprovalDialog, { props: { queue, orderIds: ['o'] }, global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN' })], stubs: { OrganizationModal: { template: '<section><slot /><slot name="footer" /></section>' } } } }) }
describe('approval confirmation', () => {
  it('surfaces the FOP rejection as an alert and never labels a rejected order successful', async () => {
    vi.mocked(submitOrderApproval).mockResolvedValue({source:'fop',requestId:'r',completedAt:'',items:[{orderId:'o',orderNumber:'SO-1',status:'failed',message:'未完成审核',documents:[{id:'d',number:'SO-1',status:'failed',message:'详细地址未识别到有效门牌号；Google校验超时',warning:null}]}]})
    const wrapper=setup('review');await flushPromises()
    await wrapper.get('[data-testid="confirm-approval"]').trigger('click');await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('有效门牌号')
    expect(wrapper.get('.approval-row-title').text()).not.toContain('审核成功')
    expect(wrapper.emitted('completed')).toHaveLength(1)
    wrapper.unmount()
  })

  it('does not submit a preview from a previous login session', async () => {
    const wrapper = setup(); await flushPromises()
    invalidateSession()
    await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(submitOrderApproval).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'mock', queue: 'review', items: [item] }) })
  it('previews associated documents before calling approval; reports warnings and refreshes', async () => {
    vi.mocked(submitOrderApproval).mockResolvedValue({ source: 'mock', requestId: 'r', completedAt: '', items: [{ orderId: 'o', orderNumber: 'SO-1', status: 'approved', message: '审核完成', documents: [{ id: 'd', number: 'AO261028000404', status: 'approved', message: '成功', warning: '发货通知生成失败' }] }] })
    const wrapper = setup(); await flushPromises()
    expect(wrapper.text()).toContain('AO261028000404'); expect(submitOrderApproval).not.toHaveBeenCalled()
    await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(submitOrderApproval).toHaveBeenCalledWith('review', expect.any(String), [{ orderId: 'o', version: 'a'.repeat(64) }])
    expect(wrapper.text()).toContain('发货通知生成失败'); expect(wrapper.emitted('completed')).toHaveLength(1)
  })
  it('includes every selected order in the result request so blocked rows remain visible', async () => {
    const blocked = { ...item, orderId: 'blocked', eligible: false, documents: [{ ...item.documents[0]!, id: 'd2', number: 'AO261028000405', eligible: false, reason: '发运未审核' }] }
    vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'mock', queue: 'review', items: [item, blocked] })
    vi.mocked(submitOrderApproval).mockResolvedValue({ source: 'mock', requestId: 'r', completedAt: '', items: [] })
    const wrapper = setup(); await flushPromises(); await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(submitOrderApproval).toHaveBeenCalledWith('review', expect.any(String), [{ orderId: 'o', version: item.version }, { orderId: 'blocked', version: item.version }])
  })
  it('blocks confirmation for ineligible documents', async () => {
    vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'fop', queue: 'review', items: [{ ...item, eligible: false, documents: [{ ...item.documents[0]!, eligible: false, reason: '发运未审核' }] }] })
    const wrapper = setup(); await flushPromises()
    expect(wrapper.text()).toContain('发运未审核')
    expect(wrapper.get('[data-testid="confirm-approval"]').attributes('disabled')).toBeDefined()
  })
  it('never automatically retries or offers reapproval after transport failure', async () => {
    vi.mocked(submitOrderApproval).mockRejectedValue(new Error('timeout'))
    const wrapper = setup(); await flushPromises(); await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('勿重复提交'); expect(wrapper.find('[data-testid="confirm-approval"]').exists()).toBe(false)
    expect(submitOrderApproval).toHaveBeenCalledTimes(1)
  })
  it.each(['review'] as const)('disables confirmation for an unsubmitted document in %s', async queue => {
    vi.mocked(previewOrderApproval).mockResolvedValue({ source: 'fop', queue, items: [{ ...item, eligible: false,
      documents: [{ ...item.documents[0]!, status: 'A', eligible: false, reason: '单据尚未提交，请先在 FOP 完成提交' }] }] })
    const wrapper = setup(queue); await flushPromises()
    expect(wrapper.text()).toContain('单据尚未提交，请先在 FOP 完成提交')
    expect(wrapper.get('[data-testid="confirm-approval"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(submitOrderApproval).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('explains confirmed readback refresh and keeps an incomplete refresh explicit', async () => {
    vi.mocked(submitOrderApproval).mockResolvedValue({ source: 'fop', requestId: 'r', completedAt: '', items: [{ orderId: 'o', orderNumber: 'SO-1', status: 'approved', message: '审核完成', documents: [] }] })
    const wrapper = setup(); await flushPromises(); await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('按 FOP 回读结果刷新清单')
    expect(wrapper.text()).toContain('如提示本地刷新未完成，请稍后同步')
    expect(wrapper.text()).toContain('待核对结果请在 FOP 查证，勿重复提交')
    expect(wrapper.text()).not.toContain('清单将刷新已确认的最新状态')
    expect(wrapper.find('[data-testid="confirm-approval"]').exists()).toBe(false)
  })

  it('does not represent simulated approval as an FOP confirmation', async () => {
    vi.mocked(submitOrderApproval).mockResolvedValue({ source: 'mock', requestId: 'r', completedAt: '', items: [{ orderId: 'o', orderNumber: 'SO-1', status: 'approved', message: '模拟审核完成', documents: [] }] })
    const wrapper = setup(); await flushPromises(); await wrapper.get('[data-testid="confirm-approval"]').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('模拟审核结果')
    expect(wrapper.text()).not.toContain('FOP 已确认审核')
  })

})

it('does not contact approval APIs for a retired allocation dialog',async()=>{
 vi.clearAllMocks();const w=setup('allocation_review');await flushPromises()
 expect(previewOrderApproval).not.toHaveBeenCalled()
 expect(w.text()).toContain('配货单审核请在 FOP')
 w.unmount()
})
