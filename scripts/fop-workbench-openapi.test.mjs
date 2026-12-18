import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, unlinkSync, mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const api = await import('./fop-workbench-openapi.mjs').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {}
  throw error
})
const config = { FOP_OPENAPI_IDENTITY: 'fake-private-identity', FOP_OPENAPI_ACCESS_TOKEN: 'fake-private-token' }
const request = { operation: 'purchase', orgNumber:'hyperzone', id: '9223372036854775806' }
const envelope = (rows = [], overrides = {}) => ({ status: true, errorCode: '0', data: { rows, pageNo: 1, pageSize: 10, totalCount: rows.length, lastPage: true, ...overrides } })
const response = value => new Response(JSON.stringify(value))

test('provides a reusable request builder and read-only runner', () => {
  assert.equal(typeof api.buildRequest, 'function')
  assert.equal(typeof api.runQuery, 'function')
})

test('sends only the creation cutoff for first order capture', () => {
  const cutoff = '2026-11-20 11:00:00'
  const { body } = api.buildRequest('order-list', {
    orgNumber: 'HZ', createtime: cutoff, pageNo: 1, pageSize: 100,
  })
  assert.deepEqual(body, {
    data: { org_number: 'HZ', createtime: cutoff }, pageNo: 1, pageSize: 100,
  })
})

test('constructs company-scoped lists and ID-based details with the current required time bounds', () => {
  for (const operation of ['order-detail', 'outbound']) {
    assert.deepEqual(api.buildRequest(operation, { id: request.id }).body, { data: { id: request.id }, pageNo: 1, pageSize: 10 })
    assert.throws(() => api.buildRequest(operation, { billno: 'OUT-1' }), /invalid-request/)
  }
  for (const operation of ['order-list', 'allocation', 'dispatch', 'delivery-notice', 'outbound-list', 'purchase-requisition', 'purchase', 'receipt-notice', 'inbound', 'receipt-adjustment', 'receipt', 'payment', 'stock']) {
    const times=api.modificationWindowOperations.includes(operation)?{startModifytime:'2026-11-01 00:00:00',endModifytime:'2026-11-16 00:00:00'}:{}
    const sourceTimes=operation==='allocation'?{start_modifytime:'1970-01-01 00:00:00',modifytime:times.startModifytime,end_modifytime:times.endModifytime}:operation==='delivery-notice'?{start_time:'1970-01-01 00:00:00',modifytime:times.startModifytime,end_modifytime:times.endModifytime}:times.startModifytime?{start_modifytime:times.startModifytime,end_modifytime:times.endModifytime}:{}
    assert.deepEqual(api.buildRequest(operation, { orgNumber: 'hyperzone', billno: 'TEST-42', id: '123', ...times, pageNo: 2, pageSize: 5 }).body,
      { data: { org_number: 'hyperzone', billno: 'TEST-42', id: ['order-list','allocation','delivery-notice'].includes(operation)?['123']:'123', ...sourceTimes }, pageNo: 2, pageSize: 5 })
    assert.throws(() => api.buildRequest(operation), /invalid-request/)
    assert.throws(() => api.buildRequest(operation, { orgNumber: '*' }), /invalid-request/)
  }
  assert.deepEqual(api.buildRequest('stock', { orgNumber: 'hyperzone' }).body.data, { org_number: 'hyperzone' })
  assert.deepEqual(api.parseArgs(['--operation', 'stock', '--org-number', 'hyperzone']), { operation: 'stock', orgNumber: 'hyperzone' })
  assert.deepEqual(api.buildRequest('rma', { customerId: '123' }).body.data, { hzkj_payingcustomer_id: '123' })
})

test('rejects audits, prototype properties, unknown inputs and absent or inexact identifiers', () => {
  for (const operation of ['auditFulfillmentOrder', 'allocation-approve', 'allocation-approval-targets', '/kapi/arbitrary', 'constructor', '__proto__']) {
    assert.throws(() => api.buildRequest(operation), /invalid-operation/)
  }
  for (const options of [{}, { id: 123 }, { id: '*' }, { id: '0' }, { id: ' 123' }, { id: '9223372036854775808' }, { id: '123', path: '/other' }]) {
    assert.throws(() => api.buildRequest('order-detail', options), /invalid-request/)
  }
  for (const billno of ['', ' ', '*', 'SO%', 'SO?', 'SO\n1', 'x'.repeat(121)]) {
    assert.throws(() => api.buildRequest('purchase', { orgNumber: 'hyperzone', billno }), /invalid-request/)
  }
  assert.throws(() => api.buildRequest('rma'), /invalid-request/)
  assert.throws(() => api.buildRequest('stock', { customerId: '123' }), /invalid-request/)
})

test('enforces page limits and typed RMA optional whitelist with real calendar dates', () => {
  for (const pageNo of [0, 1001, 1.5, '1', NaN]) assert.throws(() => api.buildRequest('stock', { orgNumber: 'hyperzone', pageNo }), /invalid-request/)
  for (const pageSize of [0, 101, 1.5, '10']) assert.throws(() => api.buildRequest('stock', { orgNumber: 'hyperzone', pageSize }), /invalid-request/)
  const options = { customerId: '123', shopId: '456', salesType: 'B', startDate: '2026-11-01', endDate: '2026-11-09', orderNumber: 'SO-7', reasonId: '789' }
  assert.deepEqual(api.buildRequest('rma', options).body.data, { hzkj_payingcustomer_id: '123', hzkj_shop_id: '456', hzkj_sales_type: 'B', start_date: '2026-11-01', end_date: '2026-11-09', str: 'SO-7', hzkj_resason_id: '789' })
  for (const extra of [{ salesType: 'refund' }, { startDate: '2026-02-30' }, { startDate: '2026-12-01', endDate: '2026-11-01' }, { str: '%' }, { orderNumber: '%' }]) {
    assert.throws(() => api.buildRequest('rma', { ...options, ...extra }), /invalid-request/)
  }
})

test('disables RMA status filtering until the historical schema and deployed states agree', () => {
  for (const orderStatus of ['no', 'partial', 'fulfilled', 'restocked', '0', '1', '3', '6', 'closed']) {
    assert.throws(() => api.buildRequest('rma', { customerId: '123', orderStatus }), /unsupported-rma-status-contract/)
  }
  assert.throws(() => api.parseArgs(['--operation', 'rma', '--customer-id', '123', '--order-status', '1']), /unsupported-rma-status-contract/)
})

test('rejects retired outbound date and array filters rather than silently ignoring them', () => {
  for (const extra of [{ startDate: '2026-11-01' }, { billnos: ['OUT-1'] }, { orgNumbers: ['hyperzone'] }, { startAuditDate: '2026-11-01T00:00:00+08:00' }]) {
    assert.throws(() => api.buildRequest('outbound-list', { orgNumber: 'hyperzone', ...extra }), /invalid-request/)
  }
})

test('queries the confirmed origin with token reuse, safe headers and no redirects', async () => {
  const result = await api.runQuery(config, request, async (url, init) => {
    assert.equal(url, 'https://hyperzone.test.kdgalaxy.com/kapi/v2/hzkj/hzkj_einkauf/hzkj_purorderbill/queryPurchase')
    assert.equal(init.redirect, 'error'); assert.equal(init.method, 'POST')
    assert.equal(init.headers.accessToken, config.FOP_OPENAPI_ACCESS_TOKEN)
    assert.equal(init.headers['x-acgw-identity'], config.FOP_OPENAPI_IDENTITY)
    assert.ok(init.signal instanceof AbortSignal)
    assert.deepEqual(JSON.parse(init.body), { data: { org_number:'hyperzone', id: request.id }, pageNo: 1, pageSize: 10 })
    return response(envelope([{ id: request.id }]))
  })
  assert.equal(result.report.success, true); assert.equal(result.report.rowCount, 1)
  assert.equal(result.rows[0].id, request.id); assert.equal(result.raw, null)
  assert.ok(!JSON.stringify(result.report).includes('fake-private'))
})

test('rejects origin and request errors before any credential acquisition', async () => {
  let calls = 0
  const fake = async () => { calls++; return response(envelope()) }
  for (const origin of ['http://hyperzone.test.kdgalaxy.com', 'https://other.example', 'https://hyperzone.test.kdgalaxy.com/evil', 'https://name:password@hyperzone.test.kdgalaxy.com']) {
    await assert.rejects(api.runQuery({ ...config, FOP_OPENAPI_BASE_URL: origin }, request, fake), /invalid-origin/)
  }
  await assert.rejects(api.runQuery(config, { operation: 'allocation-approve' }, fake), /invalid-operation/)
  assert.equal(calls, 0)
})

test('validates business envelopes and paging instead of treating HTTP 200 as success', async () => {
  for (const value of [{ status: false, message: 'fake-private' }, { ...envelope(), errorCode: 'SECRET' }, { ...envelope(), status: 'true' }, { status: true, errorCode: '0', data: {} }, envelope([], { pageNo: 2 }), envelope([], { totalCount: -1 }), envelope([], { pageSize: 0 }), envelope([], { lastPage: 'true' }), envelope([], { rows: {} })]) {
    const result = await api.runQuery(config, request, async () => response(value))
    assert.equal(result.report.success, false)
    assert.ok(!JSON.stringify(result.report).includes('fake-private'))
    assert.ok(!JSON.stringify(result.report).includes('SECRET'))
    assert.deepEqual(result.rows, [])
  }
  const empty = await api.runQuery(config, request, async () => response(envelope()))
  assert.equal(empty.report.success, true); assert.equal(empty.report.rowCount, 0)
})

test('rejects every numeric ID without rounding and can preserve raw query bytes explicitly', async () => {
  const raw = '{"status":true,"errorCode":"0","data":{"rows":[{"id":9223372036854775806}],"pageNo":1,"pageSize":10,"totalCount":1,"lastPage":true}}'
  const result = await api.runQuery(config, { ...request, saveResponse: true }, async () => new Response(raw))
  assert.equal(result.report.success, false); assert.equal(result.report.errorCategory, 'invalid-id')
  assert.deepEqual(result.rows, []); assert.equal(result.raw, raw)
  for (const row of [{ id: 1 }, { id: '1', entries: [{ hzkj_salbillentryid: Number('9223372036854775806') }] }, { billno: 'NO-ID' }]) {
    const invalid = await api.runQuery(config, request, async () => response(envelope([row])))
    assert.equal(invalid.report.errorCategory, 'invalid-id')
  }
})
test('rejects order-list responses that ignore an exact document number filter',async()=>{
 const query={operation:'order-list',orgNumber:'hyperzone',billno:'TO1'}
 const wrong=await api.runQuery(config,query,async()=>response(envelope([{id:'1',billno:'TO2'}])))
 assert.equal(wrong.report.success,false);assert.equal(wrong.report.errorCategory,'filter-mismatch');assert.deepEqual(wrong.rows,[])
 const exact=await api.runQuery(config,query,async()=>response(envelope([{id:'1',billno:'TO1'}])))
 assert.equal(exact.report.success,true)
})

test('enforces a 4 MiB stream limit even when content-length is missing or false', async () => {
  for (const headers of [{}, { 'content-length': '1' }, { 'content-length': '4194305' }]) {
    let cancelled = false
    const result = await api.runQuery(config, request, async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)) },
      cancel() { cancelled = true },
    }), { headers }))
    assert.equal(result.report.success, false); assert.equal(result.report.errorCategory, 'response-too-large')
    assert.equal(result.raw, null); assert.equal(cancelled, true)
  }
})

test('timeouts include streamed bodies and network errors never expose thrown secrets', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const pending = api.runQuery(config, request, async () => { calls++; return new Response(new ReadableStream({ pull() { return new Promise(() => {}) } })) })
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(15_001)
  const result = await pending
  assert.equal(result.report.errorCategory, 'timeout'); assert.equal(calls, 1)
  const failure = await api.runQuery(config, request, async () => { throw new Error('fake-private-token') })
  assert.equal(failure.report.errorCategory, 'network-error'); assert.ok(!JSON.stringify(failure).includes('fake-private'))
})

test('token acquisition uses the same bounded transport and does not leak token error values', async () => {
  const auth = { FOP_OPENAPI_IDENTITY: 'fake-private-identity', FOP_OPENAPI_CLIENT_ID: 'fake-client', FOP_OPENAPI_CLIENT_SECRET: 'fake-private-secret', FOP_OPENAPI_USERNAME: 'fake-user', FOP_OPENAPI_ACCOUNT_ID: 'fake-account' }
  const calls = []
  const result = await api.runQuery(auth, request, async (url, init) => {
    calls.push(url); assert.equal(init.redirect, 'error')
    if (url.endsWith('/getToken')) return response({ status: true, errorCode: '0', data: { access_token: 'fake-private-token' } })
    assert.equal(init.headers.accessToken, 'fake-private-token')
    return response(envelope())
  })
  assert.equal(calls.length, 2); assert.equal(result.report.success, true)
  const denied = await api.runQuery(auth, request, async () => response({ status: false, errorCode: 'fake-private-secret' }))
  assert.equal(denied.report.errorCategory, 'authentication-error')
  assert.ok(!JSON.stringify(denied).includes('fake-private'))
})

test('CLI parsing rejects arbitrary switches, duplicated options and noninteger pages', () => {
  assert.deepEqual(api.parseArgs(['--operation', 'order-detail', '--id', '123', '--page-no', '2', '--save-response']), { operation: 'order-detail', id: '123', pageNo: 2, saveResponse: true })
  for (const args of [[], ['--path', '/evil'], ['--operation'], ['--operation', 'stock', '--operation', 'rma'], ['--operation', 'stock', '--page-no', '1.2'], ['--operation', 'stock', '--page-size', '0x10']]) {
    assert.throws(() => api.parseArgs(args), /invalid-arguments|invalid-request/)
  }
})

test('saves original response text to a unique runtime file with owner-only permissions', () => {
  const raw = '{"id":9223372036854775806}'
  const saved = api.saveRawResponse('order-detail', raw)
  try {
    assert.ok(saved.replaceAll('\\', '/').includes('/.runtime/fop-workbench/'))
    if (process.platform !== 'win32') assert.equal(statSync(saved).mode & 0o777, 0o600)
    assert.equal(readFileSync(saved, 'utf8'), raw)
    assert.throws(() => api.saveRawResponse('../escape', raw), /invalid-operation/)
  } finally { unlinkSync(saved) }
})

test('redirect, malformed JSON and HTTP errors are sanitized without query retries', async () => {
  for (const [make, category] of [
    [() => new Response('', { status: 302, headers: { Location: 'https://other.example' } }), 'redirect-error'],
    [() => new Response('fake-private-token'), 'invalid-json'],
    [() => new Response('fake-private-token', { status: 503 }), 'http-error'],
  ]) {
    let calls = 0
    const result = await api.runQuery(config, request, async () => { calls++; return make() })
    assert.equal(result.report.errorCategory, category); assert.equal(calls, 1)
    assert.ok(!JSON.stringify(result).includes('fake-private'))
  }
})

test('CLI honors the project pause even with an alternate config and never calls transport', () => {
  const preload = 'globalThis.fetch = async () => { console.error("UNEXPECTED_NETWORK"); throw new Error("must not call") }'
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'hz-cli-pause-')))
  try{
    mkdirSync(join(dir,'scripts'));mkdirSync(join(dir,'backend'))
    for(const name of ['fop-workbench-openapi.mjs','fop-openapi-smoke.mjs','fop-confirmed-origin.mjs','fop-interface-policy.cjs','fop-budgeted-fetch.mjs','workbench-sync-runtime.mjs'])cpSync(fileURLToPath(new URL('./'+name,import.meta.url)),join(dir,'scripts',name))
    writeFileSync(join(dir,'backend/.env.fop-pause'),'FOP_QUERIES_PAUSED=true\n')
    const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, join(dir,'scripts/fop-workbench-openapi.mjs'), '--config', '/nonexistent/fop-fake-test.env', '--operation', 'order-detail', '--id', '123'], { encoding: 'utf8', env: config })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.deepEqual(JSON.parse(result.stderr), { success: false, errorCategory: 'fop_queries_paused' })
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('pause blocks workbench queries before token or transport', async () => {
  let calls = 0
  await assert.rejects(api.runQuery({ FOP_QUERIES_PAUSED: 'true' }, { operation: 'order-list', orgNumber: '100' }, async () => { calls++; throw new Error('must not call') }), /fop_queries_paused/)
  assert.equal(calls, 0)
})

 test('builds the supplied company-scoped purchase refund query without treating it as physical returns', () => {
  const query = api.buildRequest('purchase-return', {orgNumber:'hyperzone.test',pageSize:100})
  assert.equal(query.path, '/kapi/v2/hzkj/hzkj_einkauf/hzkj_purorderbill/queryPurchaseReturn')
  assert.deepEqual(query.body, {data:{org_number:'hyperzone.test'},pageNo:1,pageSize:100})
  assert.throws(() => api.buildRequest('purchase-return', {orgNumber:'hyperzone.test',status:'completed'}), /invalid-request/)
 })

test('uses the new after-sales route and sends only documented batch fields', () => {
  const ids = ['9007199254740993', '9007199254740995']
  const request = api.buildRequest('rma', { orgNumber: 'HZ', ids, pageNo: 1, pageSize: 2 })
  assert.ok(request.path.endsWith('/queryAfterSaleOrders-new'))
  assert.deepEqual(request.body, { data: { id: ids }, pageNo: 1, pageSize: 2 })
})

test('serializes a single allocation ID as an exact decimal string', () => {
  const id = '9007199254740993'
  const request = api.buildRequest('allocation', { orgNumber: 'HZ', ids: [id], pageNo: 1, pageSize: 1 })
  assert.equal(request.body.data.id, id)
})

test('uses the generic directory for all fourteen bill types and builds supported detail requests', async () => {
  const orgNumber = 'HZ', ids = ['9007199254740993', '9007199254740995']
  const window = { startModifytime:'2026-11-23 00:00:00', endModifytime:'2026-11-24 00:00:00' }
  for (const [billType, operation] of [['shipment','dispatch'],['allocation','allocation'],['purchase','purchase'],
    ['afterSale','rma'],['stock','stock'],['purchaseApply','purchase-requisition'],
    ['deliveryNotice','delivery-notice'],['receiptNotice','receipt-notice'],['inbound','inbound'],
    ['outbound','outbound-list'],['receipt','receipt'],['payment','payment'],
    ['receiptAdjustment',null],['customer','customer-registrations']]) {
    const params = { operation:'bill-ids', orgNumber, billType, ...window }
    const result = await api.runQuery(config, params, async (url, init) => {
      assert.ok(url.endsWith('/ocbsoc/bill-ids/query'))
      assert.deepEqual(JSON.parse(init.body), {query:{orgNumber,billType,...window}})
      return response({status:true,errorCode:'0',data:{orgNumber,billType,total:'2',ids}})
    })
    assert.equal(result.report.success, true)
    if (!operation) continue
    const detail = api.buildRequest(operation, {orgNumber,ids,pageNo:1,pageSize:2,
      ...(['shipment','deliveryNotice'].includes(billType)?window:{}),
      ...(billType==='customer'?{orgId:'100000',orgName:'HZ'}:{})})
    assert.deepEqual(detail.body.data.id,ids)
  }
  const bad = await api.runQuery(config, {operation:'bill-ids',orgNumber,billType:'shipment',...window},
    async () => response({status:true,errorCode:'0',data:{orgNumber,billType:'shipment',total:'2',ids:[ids[0],ids[0]]}}))
  assert.equal(bad.report.errorCategory,'invalid-response')
})

test('production order list uses id array and supports creation directory for platformOrder',()=>{
 assert.deepEqual(api.buildRequest('order-list',{orgNumber:'hyperzone',ids:['11','22']}).body.data.id,['11','22'])
 assert.equal(api.buildRequest('bill-ids',{orgNumber:'hyperzone',billType:'platformOrder',startCreatetime:'2026-12-03 17:55:00',endCreatetime:'2026-12-03 18:00:00'}).body.query.billType,'platformOrder')
})

test('relation operations use the LinkApi with a flat body and automatic bill type',()=>{
 for(const [operation,key] of [['bill-relations','orderNo','platformOrder'],['stock-relations','stockOrderNo','stock']]){
  const request=api.buildRequest(operation,{[key]:'TEST-1',level:'BILL'})
  assert.equal(request.path,'/kapi/v2/hzkj/hzkj_leadmana/openapi/links/query')
  assert.deepEqual(request.body,{billNos:['TEST-1'],level:'BILL'})
 }
})
test('current inventory uses the production published inventory search endpoint',()=>{
 assert.equal(api.buildRequest('current-inventory',{pageSize:1}).path,'/kapi/v2/hzkj/hzkj_commodity/workbench-inventory-balances/search')
})

test('LinkApi accepts 1..20 distinct exact numbers and excludes legacy mixed parameters',()=>{
 const numbers=Array.from({length:20},(_,i)=>'TO'+i)
 assert.deepEqual(api.buildRequest('bill-relations',{billNos:numbers,level:'ENTRY'}).body,{billNos:numbers,level:'ENTRY'})
 assert.deepEqual(api.parseArgs(['--operation','bill-relations','--bill-nos','TO1,IO2']).billNos,['TO1','IO2'])
 for(const billNos of [[],null,['TO1','TO1'],['*'],[12],[' TO1'],[...numbers,'TO20']])
  assert.throws(()=>api.buildRequest('bill-relations',{billNos}),/invalid-request/)
 assert.throws(()=>api.buildRequest('bill-relations',{billNos:numbers,orderNo:'TO1'}),/invalid-request/)
})
test('LinkApi checks counters and an exact one-to-one result set before publishing',()=>{
 const a={billNo:'A',success:true},b={billNo:'B',success:false}
 const base={totalCount:2,successCount:1,failureCount:1,details:[b,a]}
 assert.equal(api.indexRelationDetails(base,['A','B']).get('B').success,false)
 for(const change of [{complete:false},{successCount:2},{failureCount:0},{totalCount:3},{details:[a]},{details:[a,a]},{details:[a,{...b,billNo:'C'}]},{details:[a,{...b,success:'false'}]}])
  assert.throws(()=>api.indexRelationDetails({...base,...change},['A','B']),/invalid-response/)
})

test('LinkApi diagnostics correlate partial results without returning document numbers or messages in the report',async()=>{
 let trace
 const data={totalCount:2,successCount:1,failureCount:1,details:[{billNo:'TO1',success:true},{billNo:'IO2',success:false,message:'private'}]}
 const result=await api.runQuery(config,{operation:'bill-relations',billNos:['TO1','IO2']},async(url,init)=>{
  trace=init.headers['Idempotency-Key']
  return response({status:true,errorCode:'0',data})
 })
 assert.ok(trace)
 assert.equal(result.report.requestId,trace)
 assert.equal(result.report.rowCount,2)
 assert.equal(result.report.failureCount,1)
 assert.ok(result.report.elapsedMs>=0)
 assert.doesNotMatch(JSON.stringify(result.report),/TO1|IO2|private/)
})

test('DFF3 accepts an omitted success code only for a valid LinkApi envelope, enforcing the requested level',async()=>{
 const item={billNo:'TO1',success:true,data:{billNo:'TO1',billId:'1',billType:'platformOrder',entity:'hzkj_orders',level:'ENTRY'}}
 const data={successCount:1,failureCount:0,totalCount:1,details:[item]}
 const options={operation:'bill-relations',level:'ENTRY',billNos:['TO1']}
 const r=await api.runQuery(config,options,async()=>response({status:true,data}))
 assert.equal(r.report.success,true)
 assert.equal(api.relationDocument(item,'TO1','fulfillment','ENTRY'),item.data)
 assert.throws(()=>api.relationDocument({...item,data:{...item.data,entries:[{entryId:123}]}},'TO1','fulfillment','ENTRY'))
 assert.throws(()=>api.relationDocument(item,'TO1','fulfillment','BILL'))
 assert.equal((await api.runQuery(config,options,async()=>response({status:true,errorCode:'999',data}))).report.success,false)
 assert.equal((await api.runQuery(config,request,async()=>response({status:true,data}))).report.success,false)
})
