import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DataSource } from 'typeorm'
import { withProcurementSourceDocuments } from './collected-procurement-source-documents'

const database = process.env.INBOUND_QUERY_TEST_DB
const integration = database?.startsWith('hz_timestamp_test_') || database?.startsWith('hz_ddl_validation_') ? describe : describe.skip

integration('procurement source document SQL scope in PostgreSQL', () => {
  let db: DataSource
  beforeAll(async () => {
    db = await new DataSource({ type: 'postgres', host: '127.0.0.1', port: 55432, username: 'autoflow_demo', database,
      password: readFileSync(resolve(__dirname, '../../../../.runtime/local-demo/database-password'), 'utf8').trim(),
      extra: { options: '-c default_transaction_read_only=on -c statement_timeout=15000' }, synchronize: false }).initialize()
  })
  afterAll(async () => { if (db?.isInitialized) await db.destroy() })

  const purchase = (id: string, raw = {}, row = {}) => ({ batch_id: 'batch', entity_type: 'purchase', raw: {
    id, billno: `CG-${id}`, org_id: 'company', hzkj_cancelstatus: 'A',
    hzkj_billentry: [{ hzkj_salbillnumber: 'TO1', hzkj_local_sku_id: 'sku' }], ...raw,
  }, ...row })

  async function documents(rows: any[], orderNumber = 'TO1') {
    const query = { query: (sql: string, params: any[] = []) => db.query(`WITH hz_fop_collected_entities AS (
      SELECT * FROM jsonb_to_recordset($${params.length + 1}::jsonb) AS r(batch_id text,entity_type text,raw jsonb)
    ) ${sql}`, [...params, JSON.stringify(rows)]) }
    const result = await withProcurementSourceDocuments(query, { id: 'batch', company_id: 'company' },
      [{ id: 'order', items: [{ procurementSource: { skuId: 'sku', directQuantity: '1' } }] }],
      [{ id: 'order', billno: orderNumber, org_id: 'company', hzkj_orders_billentry: [{ id: 'line', hzkj_local_sku_id: 'sku' }] }])
    return result[0].items[0].procurementSource.documentGroups[0].documents.map((d: any) => d.id).sort()
  }

  it('keeps the company check after reference matching and accepts the verified legacy batch fallback', async () => {
    expect(await documents([
      purchase('direct'), purchase('nested', { org_id: null, org: { id: 'company' } }),
      purchase('legacy', { org_id: null }), purchase('foreign', { org_id: 'other' }),
      purchase('nested-foreign', { org_id: null, org: { id: 'other' } }), purchase('empty-company', { org_id: '' }),
      purchase('foreign-batch', {}, { batch_id: 'other' }), purchase('foreign-type', {}, { entity_type: 'stock_orders' }),
    ])).toEqual(['direct', 'legacy', 'nested'])
  })

  it('ignores missing or non-array lines without expanding another source reference', async () => {
    expect(await documents([
      ...[undefined, null, {}, 'bad', []].map((hzkj_billentry, i) => purchase(`invalid-${i}`, { hzkj_billentry })),
      purchase('unrelated', { hzkj_billentry: [{ hzkj_salbillnumber: 'OTHER', hzkj_local_sku_id: 'sku' }] }),
      purchase('valid'),
    ])).toEqual(['valid'])
  })

  it('retains source bill number fallback and native numeric reference text conversion', async () => {
    expect(await documents([purchase('source', { hzkj_billentry: [{ hzkj_srcbillnumber: 'TO1', hzkj_local_sku_id: 'sku' }] })])).toEqual(['source'])
    expect(await documents([purchase('numeric', { hzkj_billentry: [{ hzkj_salbillnumber: 42, hzkj_local_sku_id: 'sku' }] })], '42')).toEqual(['numeric'])
  })
})
