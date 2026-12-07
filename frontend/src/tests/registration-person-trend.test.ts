import {it,expect} from 'vitest'
import {registrationPersonTrend} from '@/utils/registration-person-trend'
import {SALESPERSON_TREND_COLORS} from '@/utils/salesperson-monthly-trend'
const value:any={chartId:'registrations',selectedDepartmentId:'d',departments:[{id:'d',name:'业务一部'},{id:'m',name:'营销中心'}],chartLayout:{people:[{id:'p',name:'Alex',departmentId:'d',trendColorIndex:3},{id:'q',name:'Betty',departmentId:'d',trendColorIndex:0}]},rows:[{dimension:'month',id:'2026-11',registrationCount:3}],registrationPersonMonthly:[{id:'2026-11',personId:'p',departmentId:'d',registrationCount:2},{id:'2026-11',personId:'q',departmentId:'d',registrationCount:1}]}
it('shows department and employee registration counts using revenue colors and empty months',()=>{
 const chart=registrationPersonTrend(value,{from:'2026-10-01',to:'2026-12-07'})!
 expect(chart.series.map(s=>s.data)).toEqual([[0,3,0],[0,2,0],[0,1,0]])
 expect(chart.series[1]!.itemStyle.color).toBe(SALESPERSON_TREND_COLORS[3])
 expect(chart.yAxis.minInterval).toBe(1)
 const tooltip=chart.tooltip.formatter([{dataIndex:1,seriesIndex:1}])
 expect(tooltip).toContain('Alex：2');expect(tooltip).not.toContain('$');expect(tooltip).not.toContain('Betty')
})
it('preserves marketing and summary access, and supports weekly registration counts',()=>{
 for(const extra of [{selectedDepartmentId:'m'},{summaryOnly:true},{registrationPersonMonthly:undefined}])expect(registrationPersonTrend({...value,...extra},{from:'2026-11-01',to:'2026-11-30'})).toBeUndefined()
 const chart=registrationPersonTrend({...value,rows:[{dimension:'week',id:'2026-11-28',registrationCount:2}],registrationPersonWeekly:[{id:'2026-11-28',personId:'p',registrationCount:2}]},{from:'2026-11-14',to:'2026-12-07'},'week')!
 expect(chart.series[1]!.data).toEqual([0,0,2,0])
})
