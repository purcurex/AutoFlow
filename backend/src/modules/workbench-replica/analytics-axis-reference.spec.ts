import { analyticsAxisPeriods } from './analytics-axis-reference'
import { dashboardAnalyticsQuery } from './dashboard-analytics-query'

it('uses UTC+8 calendar months across a year boundary and clips registration coverage',()=>{
 const periods=analyticsAxisPeriods(new Date('2027-01-01T00:00:00Z'))
 expect(periods.map(p=>[p.id,p.from,p.to])).toEqual([
  ['current','2027-01-01','2027-01-01'],['previous','2026-12-01','2026-12-31'],['halfYear','2026-08-01','2027-01-01'],
 ])
 const captured=analyticsAxisPeriods(new Date('2026-12-04T00:00:00Z'),{from:'2026-09-10',to:'2026-11-16'})
 expect(captured).toHaveLength(2)
 expect(captured[0]).toMatchObject({id:'previous',from:'2026-11-01',to:'2026-11-16'})
 expect(captured[1]).toMatchObject({id:'halfYear',from:'2026-09-10',to:'2026-11-16'})
 const yearStart=analyticsAxisPeriods(new Date('2027-01-01T00:00:00Z'),{from:'2026-01-01',to:'2026-12-31'})
 expect(yearStart.find(p=>p.id==='previous')).toMatchObject({from:'2026-12-01',to:'2026-12-31'})
 expect(yearStart.find(p=>p.id==='current')).toBeUndefined()
 expect(analyticsAxisPeriods(new Date('2026-01-05'))).toHaveLength(2)
})
it.each(['registrations','order_volume','customer_orders','department_receipts','salesperson_receipts'])('derives %s bounds from the same authorized source without another query',chartId=>{
 const periods=analyticsAxisPeriods(new Date('2026-12-04'))
 const query=dashboardAnalyticsQuery({batchId:'batch',companyId:'100000',employeeIds:['allowed'],members:[],start:'2026-12-01',end:'2026-12-05',chartId,summaryOnly:true,axisPeriods:periods})
 expect(query.sql).toContain('axis_grouped AS')
 expect(query.sql).toContain('FROM source CROSS JOIN axis_periods')
 expect(query.sql).not.toContain("('person',")
 expect(query.params).toContain(JSON.stringify(periods))
 expect(query.sql).not.toContain('2026-12-04')
})
