import { afterEach, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { uiText } from '@/i18n/ui-text'
import { mount } from '@vue/test-utils'
import WorkbenchPagination from '@/components/autoflow/WorkbenchPagination.vue'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import { parse as parseTemplate } from '@vue/compiler-dom'
const han = /\p{Script=Han}/u
const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []
afterEach(() => { i18n.global.locale.value = 'zh-CN' })
it('contains no Chinese in English language messages', () => {
 expect(strings(i18n.global.getLocaleMessage('en')).filter(value => han.test(value))).toEqual([])
})
it('localizes shared UI labels reactively without translating customer content', async () => {
 i18n.global.locale.value='en'
 expect(uiText('每页')).toBe('Per page')
 expect(uiText('客户提供的原始名称')).toBe('客户提供的原始名称')
 i18n.global.locale.value='zh-CN'
 expect(uiText('每页')).toBe('每页')
})
it('renders pagination controls in English', () => {
 i18n.global.locale.value='en'
 const w=mount(WorkbenchPagination,{props:{page:1,pageSize:1000,pages:2},global:{plugins:[i18n]}})
 expect(han.test(w.text())).toBe(false)
 for(const el of w.findAll('[aria-label], [title]')) expect(han.test((el.attributes('aria-label')??'')+(el.attributes('title')??''))).toBe(false)
 w.unmount()
})
it('has no untranslated static template text or control attributes', () => {
 const violations:string[]=[]
 function files(dir:string){for(const item of readdirSync(dir,{withFileTypes:true})){const path=join(dir,item.name);if(item.isDirectory())files(path);else if(path.endsWith('.vue')){
  const template=parse(readFileSync(path,'utf8')).descriptor.template
  if(!template)continue
  const visit=(node:any)=>{if(node.type===2&&han.test(node.content))violations.push(`${path}: ${node.content.trim()}`)
   if(node.type===1)for(const prop of node.props)if(prop.type===6&&prop.value&&han.test(prop.value.content))violations.push(`${path}: ${prop.name}=${prop.value.content}`)
   for(const child of node.children??[])visit(child)
  };visit(parseTemplate(template.content))
 }}}
 files(join(process.cwd(),'src/components'));files(join(process.cwd(),'src/views'))
 expect(violations).toEqual([])
})

it('localizes monthly trend tooltips including stock receipts', async () => {
 const { trendChart } = await import('@/utils/dashboard-trend')
 i18n.global.locale.value='en'
 const data = { grain:'month', from:'2026-11-01', to:'2026-11-30', currency:'USD', points:[{period:'2026-11',orderCount:2,amount:'120',fulfillmentAmount:'100',fullStockAmount:'20'}] }
 const tooltip = trendChart(data as any,'amount','Receipts').tooltip.formatter({dataIndex:0})
 expect(tooltip).toContain('Stock amount: ')
 expect(tooltip).toContain('Order count: ')
 expect(han.test(tooltip)).toBe(false)
})
it('localizes salesperson tooltips without losing monetary totals', async () => {
 const { salespersonGroupedChart } = await import('@/utils/salesperson-revenue-chart')
 i18n.global.locale.value='en'
 const rows=[{dimension:'department',id:'dept:1',label:'Sales',currency:'USD',amount:'120',fulfillmentAmount:'100',fullStockAmount:'20',orderCount:2}]
 const { option }=salespersonGroupedChart(rows as any,'amount')
 const tooltip=(option.tooltip as any).formatter([{dataIndex:0,seriesIndex:0,value:120}])
 expect(tooltip).toContain('$120')
 expect(tooltip).toContain('Stock amount: ')
 expect(han.test(tooltip)).toBe(false)
})
it('supports English country names and keeps exact ISO-code lookup', async () => {
 const { countryLabel,searchCountries }=await import('@/utils/countries')
 i18n.global.locale.value='en'
 expect(countryLabel('CN')).toBe('China')
 expect(searchCountries('United States').map(c=>c.code)).toContain('US')
 expect(searchCountries('us').map(c=>c.code)).toEqual(['US'])
 i18n.global.locale.value='zh-CN'
 expect(countryLabel('CN')).toBe('中国')
})
it('has translations for every literal shared UI label', async () => {
 const ts=await import('typescript')
 const missing:string[]=[]
 i18n.global.locale.value='en'
 function check(source:string,path:string){
  const ast=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true)
  function visit(node:import('typescript').Node){
   if(ts.isCallExpression(node)&&node.expression.getText(ast)==='uiText'){
    const first=node.arguments[0]
    if(first&&ts.isStringLiteral(first)&&han.test(uiText(first.text)))missing.push(`${path}: ${first.text}`)
   }
   ts.forEachChild(node,visit)
  }
  visit(ast)
 }
 function walk(dir:string){for(const item of readdirSync(dir,{withFileTypes:true})){
  const path=join(dir,item.name)
  if(item.isDirectory()){if(!['tests','i18n'].includes(item.name))walk(path)}
  else if(path.endsWith('.ts'))check(readFileSync(path,'utf8'),path)
  else if(path.endsWith('.vue')){
   const sfc=parse(readFileSync(path,'utf8')).descriptor
   check(sfc.scriptSetup?.content??'',path)
   if(sfc.template){const visit=(node:any)=>{
    if(node.type===5)check(node.content.content,path)
    if(node.type===1)for(const prop of node.props)if(prop.type===7&&prop.exp)check(prop.exp.content,path)
    for(const child of node.children??[])visit(child)
   };visit(parseTemplate(sfc.template.content))}
  }
 }}
 walk(join(process.cwd(),'src'))
 expect(missing).toEqual([])
})

it('switches opportunity controls immediately while preserving entered business values', async () => {
 const { default: Fields }=await import('@/components/opportunities/OpportunityFields.vue')
 const { emptyOpportunity }=await import('@/api/opportunities')
 const { nextTick }=await import('vue')
 const draft={...emptyOpportunity(),customerName:'客户原名'}
 const wrapper=mount(Fields,{props:{modelValue:draft,options:{stages:[{value:'a_Place_an_order',label:'正式下单'}],dailyVolumes:[{value:'more',label:'50以上'}],countries:[],currency:'USD'}},global:{plugins:[i18n]}})
 expect(wrapper.text()).toContain('客户名称')
 i18n.global.locale.value='en';await nextTick()
 expect(han.test(wrapper.text())).toBe(false)
 expect(wrapper.find<HTMLInputElement>('[name="customerName"]').element.value).toBe('客户原名')
 expect(wrapper.find('option[value="a_Place_an_order"]').text()).toBe('Order placed')
 i18n.global.locale.value='zh-CN';await nextTick()
 expect(wrapper.text()).toContain('正式下单')
 wrapper.unmount()
})
it('translates organization labels and compound fulfillment exceptions without altering identifiers', () => {
 i18n.global.locale.value='en'
 expect(uiText('营销中心')).toBe('Sales & Marketing')
 expect(uiText('业务一部')).toBe('Sales Department 1')
 expect(uiText('供应链中心')).toBe('Supply Chain')
 expect(uiText('发运单审核同步失败；履约状态与发运进度不一致')).toBe('Dispatch approval synchronization failed; Fulfillment status does not match dispatch progress')
 expect(uiText('sales1')).toBe('sales1')
 i18n.global.locale.value='zh-CN'
 expect(uiText('营销中心')).toBe('营销中心')
})
it('uses English department labels in chart axes without changing the source rows', async () => {
 const { salespersonGroupedChart }=await import('@/utils/salesperson-revenue-chart')
 i18n.global.locale.value='en'
 const rows=[{dimension:'department',id:'dept:1',label:'业务一部',currency:'USD',amount:'120',orderCount:2}]
 const result=salespersonGroupedChart(rows as any,'amount')
 expect((result.option.xAxis as any).data).toEqual(['Sales Department 1'])
 expect(rows[0]!.label).toBe('业务一部')
 expect(result.targets[0]?.id).toBe('dept:1')
})
