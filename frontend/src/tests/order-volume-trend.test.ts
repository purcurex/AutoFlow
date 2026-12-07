import {it,expect} from 'vitest'
import {orderVolumeTrend} from '@/utils/order-volume-trend'
import {EMPLOYEE_COLORS} from '@/utils/employee-chart-colors'
const data:any={chartId:'order_volume',selectedDepartmentId:'d',departments:[{id:'d',name:'业务一部'},{id:'m',name:'营销中心'}],chartLayout:{people:[{id:'p',name:'Alex',departmentId:'d',trendColorIndex:2}],departments:[]},rows:[{dimension:'month',id:'2026-11',orderCount:5,quantity:'8'}],personMonthly:[{id:'2026-11',personId:'p',orderCount:5,quantity:'8'}],warehouseMonthly:[{id:'2026-11',warehouseCode:'01',orderCount:3,quantity:'5'},{id:'2026-11',warehouseCode:'HNDGLB',orderCount:2,quantity:'3'}]}
it('shows department and authorized employees as counts with matching colors',()=>{
 const chart=orderVolumeTrend(data,{from:'2026-10-01',to:'2026-12-07'},'month',false)!
 expect(chart.series.map(s=>s.data)).toEqual([[0,5,0],[0,5,0]])
 expect(chart.series[1]!.itemStyle.color).toBe(EMPLOYEE_COLORS[2])
 expect(chart.tooltip.formatter([{dataIndex:1,seriesIndex:1}])).toContain('Alex：5')
 expect(chart.tooltip.formatter([{dataIndex:1,seriesIndex:1}])).not.toContain('$')
 expect(orderVolumeTrend({...data,summaryOnly:true},{from:'2026-11-01',to:'2026-11-30'},'month',false)).toBeUndefined()
})
it('shows total and warehouses for marketing and preserves quantity and weekly views',()=>{
 const chart=orderVolumeTrend({...data,selectedDepartmentId:'m'},{from:'2026-11-01',to:'2026-11-30'},'month',false)!
 expect(chart.series.map(s=>s.data)).toEqual([[5],[3],[2]])
 expect(orderVolumeTrend(data,{from:'2026-11-01',to:'2026-11-30'},'month',false,true)!.series[1]!.data).toEqual([8])
 const weekly={...data,rows:[{dimension:'week',id:'2026-11-28',orderCount:5}],personWeekly:[{id:'2026-11-28',personId:'p',orderCount:5}]}
 expect(orderVolumeTrend(weekly,{from:'2026-11-14',to:'2026-12-07'},'week',false)!.series[1]!.data).toEqual([0,0,5,0])
})
