import {it,expect} from 'vitest'
import {customerRevenueTrend} from '@/utils/customer-revenue-trend'
const input:any={chartId:'customer_orders',departments:[{id:'d',name:'业务一部'}],selectedDepartmentId:'d',rows:[],customerRevenueTop:[{customerId:'a',customerName:'Customer',amount:'100',periods:[{grain:'month',id:'2026-11',amount:'100',orderCount:2,fulfillmentAmount:'80',fullStockAmount:'20'}]},{customerId:'b',customerName:'Customer',amount:'50',periods:[{grain:'month',id:'2026-11',amount:'50',orderCount:20,fulfillmentAmount:'50',fullStockAmount:'0'}]}]}
it('uses server revenue rank, complete periods and distinguishable customer names',()=>{
 const chart=customerRevenueTrend(input,{from:'2026-10-01',to:'2026-12-07'})!
 expect(chart.series.map(s=>s.data)).toEqual([[0,100,0],[0,50,0]])
 expect(chart.series.map(s=>s.name)).toEqual(['Customer (a)','Customer (b)'])
 expect(chart.tooltip.formatter([{dataIndex:1}])).toContain('$100.00')
 expect(new Set(chart.series.map(s=>s.lineStyle.color)).size).toBe(2)
})
it('never exposes personal customers for summary-only access',()=>{
 expect(customerRevenueTrend({...input,summaryOnly:true},{from:'2026-11-01',to:'2026-11-30'})).toBeUndefined()
})
