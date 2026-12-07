import { dashboardAnalyticsQuery } from './dashboard-analytics-query'
const input = { batchId:'b', companyId:'100000', employeeIds:['70'], members:[], start:'2026-11-01',end:'2026-12-01',chartId:'order_volume',summaryOnly:false }
it('keeps incomplete monetary periods in a trend instead of excluding them and filling false zeroes',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts',trend:{dimension:'person',id:'70',grain:'day'}})
 const grouped=q.sql.split('), grouped AS (')[1]!.split(') SELECT jsonb_build_object')[0]!
 expect(grouped).toContain('CASE WHEN count(order_amount)=count(*) THEN sum(order_amount)::text END')
 expect(grouped).not.toContain('order_amount IS NOT NULL')
  expect(q.params[q.params.length-1]).toBe('70')
})
it.each([undefined,'USD','CNY'])('keeps department performance in USD even with a legacy %s currency filter',currency=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'department_receipts',currency})
 expect(q.params[7]).toBe('USD')
 expect(q.sql.indexOf('currency=$8')).toBeLessThan(q.sql.indexOf('sum(order_amount)'))
 expect(dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts',currency:'CNY'}).params[7]).toBe('CNY')
})
it('aggregates source orders once, filters before grouping, and preserves numeric precision',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'department_receipts',warehouseCode:"WH'1",currency:'USD'})
 expect(q.params).toContainEqual(["WH'1"]);expect(q.sql).not.toContain("WH'1")
 expect(q.sql).toContain('paid_at >=');expect(q.sql).toContain('owner_employee_id = ANY')
 expect(q.sql).toContain("WHEN f.entity_type='fulfillment' THEN 'hzkj_total_amount'");expect(q.sql).not.toContain('hzkj_curtotalamount')
 expect(q.sql).toContain('sum(order_amount)::text');expect(q.sql).toContain("CASE WHEN count(*)=1");expect(q.sql).toContain("GROUP BY l->>'hzkj_src_order'")
})
it('does not expose salesperson or customer grouping for collaboration summaries',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'customer_orders',summaryOnly:true})
 expect(q.sql).not.toContain("('customer',");expect(q.sql).not.toContain("('person',")
})
it('uses the confirmed USD contract only for missing fulfillment currency in the confirmed company',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts'})
 expect(q.sql).toContain("f.company_id='100000' AND f.entity_type IN ('fulfillment','stock')")
 expect(q.sql).toContain("IS NULL THEN 'USD'")
 expect(q.sql).toContain("'amountsByCurrency'")
 expect(q.sql).toContain("'person'")
})
it('counts customer creations through exact current UserField/account IDs, filtering before grouping',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'registrations',members:[{employeeId:'70',fopUserId:'700',name:'Alex'}]})
 expect(q.sql).toContain('hz_fop_collected_customer_registrations')
 expect(q.sql).toContain('m."fopUserId"=f.source_owner_user_id')
 expect(q.sql).toContain('m."employeeId"=ANY($3::text[])')
 expect(q.sql).toContain('created_at >= $4::timestamptz AND created_at < $5::timestamptz')
 expect(q.sql).toContain('WHERE x."fopUserId"=m."fopUserId")=1')
 expect(q.sql).not.toContain('paid_at >=')
 expect(q.sql).not.toContain('hzkj_biz_user_name')
 expect(q.sql).toContain("'registrationCount'")
 expect(q.sql).toContain("('day',to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD')")
 expect(q.params[2]).toEqual(['70'])
 const summary=dashboardAnalyticsQuery({...input,chartId:'registrations',summaryOnly:true})
 expect(summary.sql).not.toContain("('person',")
 expect(summary.sql).toContain("('month',")
 expect(summary.sql).toContain("('day',")
})
it('counts paid fulfillment separately from full-stock revenue in the same filtered scope',()=>{
 const {sql}=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts',currency:'USD'})
 expect(sql).toContain("'fulfillmentOrderCount',(SELECT count(*)::int FROM filtered WHERE entity_type='fulfillment')")
 expect(sql).toContain("'fullStockAmount',(SELECT CASE WHEN count(order_amount)=count(*) THEN coalesce(sum(order_amount),0)::text END FROM filtered WHERE entity_type='stock')")
})

it('groups weekly receipts in UTC+8 Saturday periods while retaining the selected date bounds and owner',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts',trend:{dimension:'person',id:'70',grain:'week'}})
 expect(q.sql).toContain("date_trunc('week', (paid_at AT TIME ZONE 'Asia/Shanghai') + interval '2 days') - interval '2 days'")
 expect(q.params).toContain(input.start);expect(q.params).toContain(input.end);expect(q.params[q.params.length-1]).toBe('70')
})
it('returns department-month revenue aggregates from the same filtered source without changing the total',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'department_receipts',summaryOnly:true})
 expect(q.sql).toContain("'departmentMonthly'")
 expect(q.sql).toContain('GROUP BY department_id,department_name,to_char(paid_at')
 expect(q.sql).toContain('FROM filtered')
 expect(dashboardAnalyticsQuery(input).sql).not.toContain("'departmentMonthly'")
})

it('includes monthly warehouse revenue from the same filtered paid facts',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'department_receipts'})
 expect(q.sql).toContain("'warehouseMonthly'")
 expect(q.sql).toContain('warehouse_code "warehouseCode"')
 expect(q.sql).toContain("FROM filtered GROUP BY warehouse_code,to_char(paid_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM')")
})

it('returns monthly employee revenue only within authorized non-summary facts',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts'})
 expect(q.sql).toContain("'personMonthly'")
 expect(q.sql).toContain('GROUP BY owner_employee_id,department_id,')
 expect(q.params[2]).toEqual(['70'])
 expect(dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts',summaryOnly:true}).sql).not.toContain("'personMonthly'")
})

it('includes monthly and weekly warehouse revenue in salesperson analytics using the same filtered facts',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'salesperson_receipts'})
 expect(q.sql).toContain("'warehouseMonthly'");expect(q.sql).toContain("'warehouseWeekly'")
 expect(q.sql).toContain('FROM filtered GROUP BY warehouse_code,')
 expect(q.params[2]).toEqual(['70'])
})
it('returns employee and warehouse count trends without monetary aggregates for order volume',()=>{
 const q=dashboardAnalyticsQuery(input)
 expect(q.sql).toContain("'personMonthly'");expect(q.sql).toContain("'personWeekly'")
 expect(q.sql).toContain("'warehouseMonthly'");expect(q.sql).toContain('count(*)::int "orderCount",NULL::text amount');expect(q.sql).toContain("'warehouseDaily'")
 expect(dashboardAnalyticsQuery({...input,summaryOnly:true}).sql).not.toContain("'personMonthly'")
})
it('ranks five customers by full selected-period revenue, never by order count',()=>{
 const q=dashboardAnalyticsQuery({...input,chartId:'customer_orders'})
 expect(q.sql).toContain("'customerRevenueTop'")
 expect(q.sql).toContain('sum(order_amount) total')
 expect(q.sql).toContain('HAVING count(order_amount)=count(*) ORDER BY total DESC,customer_id LIMIT 5')
 expect(q.params[2]).toEqual(['70'])
 expect(dashboardAnalyticsQuery({...input,chartId:'customer_orders',summaryOnly:true}).sql).not.toContain("'customerRevenueTop'")
})
