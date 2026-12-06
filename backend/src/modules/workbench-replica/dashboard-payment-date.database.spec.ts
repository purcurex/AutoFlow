import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { dashboardAnalyticsQuery } from './dashboard-analytics-query'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client } = require('pg')
const integration = process.env.RUN_DASHBOARD_PAYMENT_DATE_SQL_TEST === '1' ? describe : describe.skip

integration('dashboard receipt date diagnostics in PostgreSQL TEMP tables', () => {
  let client: any
  const input = { batchId: 'b', companyId: '100000', employeeIds: ['alice'], members: [], start: '2026-11-01', end: '2026-12-01', chartId: 'order_volume', summaryOnly: false }
  async function run(extra = {}) {
    const q = dashboardAnalyticsQuery({ ...input, ...extra })
    return (await client.query(q.sql, q.params)).rows[0].analytics
  }
  beforeAll(async () => {
    const env = parseEnv(readFileSync(resolve(__dirname, '../../../.env.workbench.local'), 'utf8'))
    if (env.DB_HOST !== '127.0.0.1' || env.DB_PORT !== '55432' || env.DB_DATABASE !== 'autoflow_local_demo') throw Error('Local test database required')
    client = new Client({ host: env.DB_HOST, port: +env.DB_PORT, user: env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_DATABASE })
    await client.connect(); await client.query('BEGIN'); await client.query("SET LOCAL statement_timeout='15s'")
    await client.query(`CREATE TEMP TABLE hz_fop_collected_analytics_facts(batch_id text,company_id text,entity_type text,source_id text,document_number text,paid_at timestamptz,owner_employee_id text,raw jsonb,facts jsonb,quantity numeric,raw_status text,currency_code text)`)
    await client.query(`CREATE TEMP TABLE hz_fop_collected_customer_registrations(batch_id text,company_id text,source_entity text,source_id text,source_owner_user_id text)`)
    // All have a C-end payment date, including the unpaid and undated records.
    const rows = [
      ['dated', '1', 'WH1', 'USD', 'alice', '2026-11-05'],
      ['unpaid', '0', 'WH1', 'USD', 'alice', null],
      ['paid-missing', '1', 'WH1', 'USD', 'alice', null],
      ['unknown', null, 'WH2', 'USD', 'alice', null],
      ['new-status', 'new', 'WH2', 'USD', 'alice', null],
      ['other-currency', '0', 'WH2', 'CNY', 'alice', null],
      ['outside-scope', '1', 'WH1', 'USD', 'bob', null],
    ]
    for (const [id, status, warehouse, currency, owner, paidAt] of rows) {
      await client.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','fulfillment',$1,$1,$2,$3,$4,$5,1,'C',$6)`, [id, paidAt, owner,
        JSON.stringify({ hzkj_receipt_status: status, hzkj_receipt_date: paidAt, hzkj_datetimefield: '2026-11-03 12:00:00', hzkj_settlecurrency_number: currency }),
        JSON.stringify({ warehouse: { number: warehouse }, scope: { verified: true, companyId: '100000' }, sourceOwnershipVerified: true }), currency])
    }
  })
  afterAll(async () => { if (client) { await client.query('ROLLBACK'); await client.end() } })
  it('separates unpaid, paid-but-undated and unknown without using C-end payment or bill approval', async () => {
    expect(await run()).toMatchObject({ orderCount: 1, missingPaidAtCount: 5, missingPaidAtBreakdown: { unpaid: 2, paid: 1, unknown: 2 } })
  })
  it('applies the same warehouse and currency scope to undated counts', async () => {
    expect(await run({ warehouseCode: 'WH1' })).toMatchObject({ orderCount: 1, missingPaidAtCount: 2, missingPaidAtBreakdown: { unpaid: 1, paid: 1, unknown: 0 } })
    expect(await run({ warehouseCode: 'WH2', currency: 'USD' })).toMatchObject({ orderCount: 0, missingPaidAtCount: 2, missingPaidAtBreakdown: { unpaid: 0, paid: 0, unknown: 2 } })
    expect(await run({ employeeIds: [] })).toMatchObject({ orderCount: 0, missingPaidAtCount: 0, missingPaidAtBreakdown: { unpaid: 0, paid: 0, unknown: 0 } })
  })
  it.each(['department_receipts', 'salesperson_receipts', 'customer_orders', 'order_volume'])('omits paid zero-amount date warnings in %s without dropping dated zero-amount records', async chartId => {
    await client.query('SAVEPOINT paid_zero')
    try {
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_total_amount":"0.00"}'::jsonb`)
      const result = await run({ chartId })
      expect(result).toMatchObject({ orderCount: 1, missingAmountCount: 0, missingPaidAtCount: chartId === 'order_volume' ? 4 : 0,
        missingPaidAtBreakdown: { paid: 0, unpaid: chartId === 'order_volume' ? 2 : 0, unknown: chartId === 'order_volume' ? 2 : 0 } })
      if (chartId !== 'order_volume') expect(result.amountsByCurrency).toEqual([{ currency: 'USD', amount: '0.00', orderCount: 1 }])
    } finally { await client.query('ROLLBACK TO SAVEPOINT paid_zero') }
  })
  it('retains paid date warnings for positive, negative, tiny nonzero and unknown amounts', async () => {
    await client.query('SAVEPOINT nonzero_or_unknown')
    try {
      for (const amount of ['12.34', '-0.59', '0.0001', null, '', 'invalid']) {
        await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||$1::jsonb WHERE source_id='paid-missing'`, [JSON.stringify({ hzkj_total_amount: amount })])
        expect(await run({ chartId: 'department_receipts' })).toMatchObject({ missingPaidAtCount: 1, missingPaidAtBreakdown: { paid: 1, unpaid: 0, unknown: 0 } })
      }
    } finally { await client.query('ROLLBACK TO SAVEPOINT nonzero_or_unknown') }
  })
  it('uses the paid stock order amount for date warnings and preserves nonzero or missing stock amounts', async () => {
    await client.query('SAVEPOINT stock_zero')
    try {
      // Stock payment is recorded by order status even when receipt status is empty.
      for (const [id, amount, paidAt] of [['stock-zero', '0.00', null], ['stock-nonzero', '0.59', null], ['stock-missing', null, null], ['stock-dated', '0.00', '2026-11-05']]) {
        await client.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','stock',$1,$1,$2,'alice',$3,$4,1,'C','USD')`, [id, paidAt,
          JSON.stringify({ hzkj_orderstatus: '2', hzkj_receipt_status: '', hzkj_stock_type: '1', hzkj_refund_status: 'none', hzkj_order_amount: amount }),
          JSON.stringify({ warehouse: { number: 'WH1' }, scope: { verified: true, companyId: '100000' }, sourceOwnershipVerified: true })])
      }
      expect(await run({ chartId: 'department_receipts' })).toMatchObject({ orderCount: 2, missingPaidAtCount: 3, missingPaidAtBreakdown: { paid: 3, unpaid: 0, unknown: 0 }, amountsByCurrency: [{ amount: '0.00', orderCount: 1 }] })
      expect(await run({ chartId: 'order_volume', entityType: 'stock' })).toMatchObject({ orderCount: 1, missingPaidAtCount: 2, missingPaidAtBreakdown: { paid: 2, unpaid: 0, unknown: 0 } })
    } finally { await client.query('ROLLBACK TO SAVEPOINT stock_zero') }
  })
  it('omits free samples and samples without a receipt from missing-date diagnostics, retains paid sample income',async()=>{
    await client.query('SAVEPOINT samples')
    try {
      const sample={hzkj_billtype:{number:'hzkj_orders_BT_Sample'},hzkj_total_amount:'0.00'}
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||$1::jsonb WHERE source_id='paid-missing'`,[JSON.stringify(sample)])
      expect(await run()).toMatchObject({missingPaidAtCount:4})
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_total_amount":"12.34"}'::jsonb WHERE source_id='paid-missing'`)
      expect(await run()).toMatchObject({missingPaidAtCount:4})
      await client.query(`INSERT INTO hz_fop_collected_analytics_facts(batch_id,company_id,entity_type,source_id,document_number,raw) VALUES('b','100000','receipt','sr','SR','{"hzkj_src_type":"B","hzkj_src_bill":"paid-missing"}')`)
      expect(await run()).toMatchObject({missingPaidAtCount:5})
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET paid_at='2026-11-05' WHERE source_id='paid-missing'`)
      expect(await run({chartId:'department_receipts'})).toMatchObject({amountsByCurrency:[{amount:'12.34'}]})
    } finally {await client.query('ROLLBACK TO SAVEPOINT samples')}
  })
  it('excludes refunded full-payment and deposit stock from volume, trend and prior periods while retaining unknown and partial refunds', async () => {
    await client.query('SAVEPOINT stock_volume_refunds')
    try {
      const rows = [
        ['normal', '1', 'none', '2026-11-05', 'alice'],
        ['refunded', '1', 'refunded', '2026-11-05', 'alice'],
        ['deposit-refunded', '2', 'refunded', '2026-11-05', 'alice'],
        ['partial', '1', 'partial_refunded', '2026-11-05', 'alice'],
        ['blank', '1', '', '2026-11-05', 'alice'],
        ['null', '1', null, '2026-11-05', 'alice'],
        ['missing', '1', undefined, '2026-11-05', 'alice'],
        ['other-owner', '1', 'none', '2026-11-05', 'bob'],
        ['undated-refunded', '1', 'refunded', null, 'alice'],
        ['prior-normal', '1', 'none', '2026-10-05', 'alice'],
        ['prior-refunded', '1', 'refunded', '2026-10-05', 'alice'],
      ]
      for (const [id, type, refund, paidAt, owner] of rows) {
        await client.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','stock',$1,$1,$2,$3,$4,$5,1,'C','USD')`, [id, paidAt, owner,
          JSON.stringify({ hzkj_orderstatus: '2', hzkj_stock_type: type, hzkj_refund_status: refund, hzkj_order_amount: '10.00' }),
          JSON.stringify({ warehouse: { number: 'WH1' }, scope: { verified: true, companyId: '100000' }, sourceOwnershipVerified: true })])
      }
      const options = { entityType: 'stock', members: [{ employeeId: 'alice', name: 'Alice', departmentId: 'd1' }] }
      const volume = await run(options)
      expect(volume).toMatchObject({ orderCount: 5, totalQuantity: '5', missingPaidAtCount: 0 })
      expect(volume.rows.find((r: any) => r.dimension === 'person')).toMatchObject({ id: 'alice', orderCount: 5, quantity: '5' })
      expect(await run({ ...options, summaryOnly: true })).toMatchObject({ orderCount: 5 })
      expect(await run({ ...options, trend: { dimension: 'person', id: 'alice', grain: 'month' } })).toMatchObject({ orderCount: 5, rows: [{ id: '2026-11', orderCount: 5 }] })
      expect(await run({ ...options, start: '2026-10-01', end: '2026-11-01' })).toMatchObject({ orderCount: 1 })
      expect(await run({ ...options, employeeIds: [] })).toMatchObject({ orderCount: 0 })
      expect(await run({ ...options, warehouseCode: 'WH2' })).toMatchObject({ orderCount: 0 })
      // Paid full stock defaults blank/null/absent refund status to no refund; partial refunds stay excluded.
      expect(await run({ ...options, chartId: 'customer_orders' })).toMatchObject({ orderCount: 5, fulfillmentOrderCount: 1, fullStockAmount: '40.00' })
    } finally { await client.query('ROLLBACK TO SAVEPOINT stock_volume_refunds') }
  })
  it('keeps fulfillment volume unchanged by the stock-only refund exclusion', async () => {
    await client.query('SAVEPOINT fulfillment_refunds')
    try {
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_refund_status":"refunded"}'::jsonb WHERE source_id='dated'`)
      expect(await run()).toMatchObject({ orderCount: 1 })
    } finally { await client.query('ROLLBACK TO SAVEPOINT fulfillment_refunds') }
  })
  it.each(['department_receipts', 'salesperson_receipts', 'customer_orders'])('counts paid full stock with empty refund status in %s, retaining payment, type and permission filters', async chartId => {
    await client.query('SAVEPOINT empty_stock_refund')
    try {
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_total_amount":"20.00"}'::jsonb,facts=facts||'{"customer":{"id":"c1","name":"Customer"}}'::jsonb WHERE source_id='dated'`)
      await client.query(`INSERT INTO hz_fop_collected_customer_registrations VALUES('b','100000','hzkj_member_customer','c1','900')`)
      const rows = [
        ['normal', 'none', '1', '2', '10.00', '2026-11-05', 'alice'],
        ['blank', '', '1', '2', '47.71', '2026-11-05', 'alice'],
        ['null', null, '1', '2', '3.29', '2026-11-05', 'alice'],
        ['missing', undefined, '1', '2', '2.00', '2026-11-05', 'alice'],
        ['whitespace', '   ', '1', '2', '1.00', '2026-11-05', 'alice'],
        ['refunded', 'refunded', '1', '2', '100.00', '2026-11-05', 'alice'],
        ['partial', 'partial_refunded', '1', '2', '100.00', '2026-11-05', 'alice'],
        ['unknown', 'new_unknown_status', '1', '2', '100.00', '2026-11-05', 'alice'],
        ['unpaid', '', '1', '1', '100.00', '2026-11-05', 'alice'],
        ['deposit', '', '2', '2', '100.00', '2026-11-05', 'alice'],
        ['other-owner', '', '1', '2', '100.00', '2026-11-05', 'bob'],
        ['undated', '', '1', '2', '5.00', null, 'alice'],
      ]
      for (const [id, refund, type, status, amount, paidAt, owner] of rows) {
        await client.query(`INSERT INTO hz_fop_collected_analytics_facts VALUES('b','100000','stock',$1,$1,$2,$3,$4,$5,1,'C','USD')`, [id, paidAt, owner,
          JSON.stringify({ hzkj_orderstatus: status, hzkj_stock_type: type, hzkj_refund_status: refund, hzkj_order_amount: amount }),
          JSON.stringify({ customer: { id: 'c1', name: 'Customer' }, warehouse: { number: 'WH1' }, scope: { verified: true, companyId: '100000' }, sourceOwnershipVerified: true })])
      }
      const options = { chartId, members: [{ employeeId: 'alice', fopUserId: '900', name: 'Alice', departmentId: 'd1' }] }
      expect(await run(options)).toMatchObject({ orderCount: 6, fulfillmentOrderCount: 1, fullStockAmount: '64.00', amountsByCurrency: [{ currency: 'USD', amount: '84.00', orderCount: 6 }], missingPaidAtBreakdown: { paid: 2 } })
      expect(await run({ ...options, trend: { dimension: 'person', id: 'alice', grain: 'month' } })).toMatchObject({ orderCount: 6, rows: [{ id: '2026-11', amount: '84.00', fullStockAmount: '64.00' }] })
      if (chartId === 'customer_orders') expect(await run({ ...options, contribution: { dimension: 'person', id: 'alice' } })).toMatchObject({ orderCount: 6, customerCount: 1, rows: [{ id: 'c1', amount: '84.00', orderCount: 6 }] })
    } finally { await client.query('ROLLBACK TO SAVEPOINT empty_stock_refund') }
  })
  it('does not assign undated records to the selected payment period', async () => {
    expect(await run({ start: '2026-10-01', end: '2026-11-01' })).toMatchObject({ orderCount: 0, missingPaidAtCount: 5, missingPaidAtBreakdown: { unpaid: 2, paid: 1, unknown: 2 } })
  })
  it('does not execute receipt fallback aggregation when source order amounts are complete',async()=>{
    await client.query('SAVEPOINT lazy_receipts')
    try{
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_total_amount":"12.34"}'::jsonb`)
      const q=dashboardAnalyticsQuery(input)
      const plan=(await client.query('EXPLAIN (ANALYZE,FORMAT JSON) '+q.sql,q.params)).rows[0]['QUERY PLAN'][0].Plan
      const receiptPlans:any[]=[]
      const visit=(node:any)=>{if(node['Subplan Name']==='CTE receipt_totals')receiptPlans.push(node);for(const child of node.Plans??[])visit(child)}
      visit(plan)
      expect(receiptPlans).toHaveLength(1)
      expect(receiptPlans[0]['Actual Loops']).toBe(0)
      expect(await run()).toMatchObject({orderCount:1,missingAmountCount:0})
    }finally{await client.query('ROLLBACK TO SAVEPOINT lazy_receipts')}
  })
  it('retains exact receipt fallback, source amount precedence and ambiguity protection',async()=>{
    await client.query('SAVEPOINT fallback_receipts')
    try{
      const receipt={hzkj_receive_type:'A',hzkj_settlecurrency_number:'USD',entryentity:[{id:'line',hzkj_src_order:'dated',hzkj_entry_src_type:'A',hzkj_samount:'9.99001'}]}
      await client.query(`INSERT INTO hz_fop_collected_analytics_facts(batch_id,company_id,entity_type,source_id,document_number,raw,raw_status,currency_code) VALUES('b','100000','receipt','receipt','R1',$1,'C','USD')`,[JSON.stringify(receipt)])
      const options={chartId:'salesperson_receipts',members:[{employeeId:'alice',name:'Alice',departmentId:'d1'}],trend:{dimension:'person' as const,id:'alice',grain:'month' as const}}
      expect(await run(options)).toMatchObject({orderCount:1,missingAmountCount:0,amountsByCurrency:[{currency:'USD',amount:'9.99001'}]})
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw||'{"hzkj_total_amount":"2.12345"}'::jsonb WHERE source_id='dated'`)
      expect(await run(options)).toMatchObject({amountsByCurrency:[{amount:'2.12345'}]})
      await client.query(`UPDATE hz_fop_collected_analytics_facts SET raw=raw-'hzkj_total_amount' WHERE source_id='dated'`)
      await client.query(`INSERT INTO hz_fop_collected_analytics_facts SELECT batch_id,company_id,entity_type,'receipt2','R2',paid_at,owner_employee_id,raw,facts,quantity,raw_status,currency_code FROM hz_fop_collected_analytics_facts WHERE source_id='receipt'`)
      expect(await run(options)).toMatchObject({orderCount:1,missingAmountCount:1,amountsByCurrency:[],rows:[{amount:null}]})
      await client.query(`DELETE FROM hz_fop_collected_analytics_facts WHERE source_id='receipt2'`)
      await client.query(`INSERT INTO hz_fop_collected_analytics_facts SELECT batch_id,company_id,entity_type,'duplicate','dated',paid_at,owner_employee_id,raw,facts,quantity,raw_status,currency_code FROM hz_fop_collected_analytics_facts WHERE source_id='dated'`)
      expect(await run(options)).toMatchObject({orderCount:2,missingAmountCount:2,amountsByCurrency:[]})
    }finally{await client.query('ROLLBACK TO SAVEPOINT fallback_receipts')}
  })
})
