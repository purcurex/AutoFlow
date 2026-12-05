import { describe, it, expect } from 'vitest'
import { mobileNavigation, mobilePath, mobileTab, mobileLoginLocation, mobileQueues } from '../mobile/navigation'
import { labelMobileTables } from '../mobile/table-cards'
describe('mobile navigation', () => {
 it('uses the approved bottom order', () => expect(mobileNavigation.map(n=>n.label)).toEqual(['首页','分析','工作台','客户','我的']))
 it('preserves filters and deep links without leaving mobile', () => {
  expect(mobilePath('/workbench/dispatch?queue=completed&search=TO1')).toBe('/m/workbench/dispatch?queue=completed&search=TO1')
  expect(mobilePath('/dashboard')).toBe('/m');expect(mobilePath('/m/leads/42')).toBe('/m/leads/42')
  expect(mobilePath('//other.example')).toBe('/m');expect(mobilePath('https://other.example')).toBe('/m')
 })
 it('keeps login return path and navigation selection', () => {
  expect(mobileLoginLocation('/m/workbench/sales?queue=review')).toEqual({path:'/m/login',query:{redirect:'/m/workbench/sales?queue=review'}})
  expect(mobileTab('/m/opportunities/new')).toBe('customers');expect(mobileTab('/m/workbench/warehouse')).toBe('workbench');expect(mobileTab('/m/analysis')).toBe('analysis')
 })
 it('covers all five roles', () => {
  expect(Object.keys(mobileQueues)).toEqual(['sales','dispatch','procurement','allocation','warehouse'])
  expect(mobileQueues.warehouse.map(q=>q.queue)).toContain('receipt_notices');expect(mobileQueues.sales.map(q=>q.queue)).toContain('exceptions')
 })
})
describe('mobile table cards', () => {
 it('labels actual cells without replacing controls', () => {
  const root=document.createElement('div');root.innerHTML='<table><thead><tr><th>订单编号</th><th><button>付款时间 ↑</button></th></tr></thead><tbody><tr><td>TO1</td><td><button>明细</button></td></tr></tbody></table>'
  const action=root.querySelector('td button');labelMobileTables(root)
  expect(root.querySelectorAll('td')[1]?.dataset.mobileLabel).toBe('付款时间 ↑');expect(root.querySelector('td:nth-child(2) button')).toBe(action)
  expect(root.querySelector('table')?.classList.contains('mobile-card-table')).toBe(true)
 })
 it('keeps spanning rows whole and nested tables unchanged',()=>{
  const root=document.createElement('div');root.innerHTML='<table><thead><tr><th>单号</th><th>商品</th></tr></thead><tbody><tr><td colspan="2">暂无数据</td></tr><tr><td>TO1</td><td><table><tr><td>SKU</td></tr></table></td></tr></tbody></table>'
  labelMobileTables(root);expect(root.querySelector('td[colspan]')?.classList.contains('mobile-wide-cell')).toBe(true);expect(root.querySelector('td table')?.classList.contains('mobile-card-table')).toBe(false)
 })
})
it('allows secondary fields to be disclosed without duplicate controls',()=>{
 const root=document.createElement('div');root.innerHTML='<table><thead><tr><th>订单编号</th><th>业务员</th><th>商品信息</th></tr></thead><tbody><tr><td>TO1</td><td>Alex</td><td>SKU1</td></tr></tbody></table>'
 labelMobileTables(root);labelMobileTables(root)
 const toggle=root.querySelector<HTMLButtonElement>('[data-mobile-details]')
 expect(toggle).not.toBeNull();expect(root.querySelectorAll('[data-mobile-details]')).toHaveLength(1)
 toggle!.click();expect(toggle?.getAttribute('aria-expanded')).toBe('true')
 expect(root.querySelector('tbody tr')?.classList.contains('mobile-details-open')).toBe(true)
})

it('reflows analytics detail tables without hiding metrics or changing their values',()=>{
 const root=document.createElement('div');root.innerHTML='<section class="freight-analysis"><table><thead><tr><th>周期</th><th>运费</th><th>计费重量</th></tr></thead><tbody><tr><th>六月</th><td>1200</td><td>30kg</td></tr></tbody></table></section>'
 labelMobileTables(root);expect(root.querySelector('table')?.classList.contains('mobile-card-table')).toBe(true)
 expect(root.querySelectorAll('.mobile-secondary-cell')).toHaveLength(0);expect(root.querySelectorAll('td')[1]?.dataset.mobileLabel).toBe('计费重量')
 expect(root.textContent).toContain('30kg')
})

it('keeps all metrics visible in teleported freight detail tables',()=>{
 const body=document.createElement('div');body.innerHTML='<dialog class="freight-dialog"><table><thead><tr><th>发运单号</th><th>确认时间</th><th>有效计费重量 kg</th></tr></thead><tbody><tr><td>FY1</td><td>2026-12-05</td><td>1.20</td></tr></tbody></table></dialog>'
 labelMobileTables(body);expect(body.querySelectorAll('.mobile-secondary-cell')).toHaveLength(0);expect(body.querySelector('table')?.classList.contains('mobile-card-table')).toBe(true)
 expect(body.querySelectorAll('td')[2]?.dataset.mobileLabel).toBe('有效计费重量 kg')
})
