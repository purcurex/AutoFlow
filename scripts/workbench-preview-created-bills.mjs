import { setTimeout as sleep } from 'node:timers/promises'
import { buildRequest, runQuery } from './fop-workbench-openapi.mjs'
import { readSyncConfig, syncRuntimeRequire, syncScope } from './workbench-sync-runtime.mjs'
import { prepareTimestampPagedExecution } from './workbench-timestamp-sync.mjs'

const operations = {
  shipment: 'dispatch', allocation: 'allocation', purchase: 'purchase',
  afterSale: 'rma', stock: 'stock', purchaseApply: 'purchase-requisition',
}

function detailWindow(type, begin, end) {
  // The ID directory selects by creation. Use a separate lower bound for the required modification filter.
  if (type === 'shipment') return { startModifytime: '1970-01-01 00:00:00', endModifytime: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ') }
  if (type === 'afterSale') return { startDate: begin.slice(0, 10), endDate: end.slice(0, 10) }
  if (type === 'purchaseApply') return {}
  return { startTime: begin, endTime: end }
}

function businessCode(result) {
  if (result.report.success || !result.raw) return undefined
  try {
    const code = String(JSON.parse(result.raw).errorCode)
    if (/^[A-Za-z0-9_-]{1,32}$/.test(code)) return code
  } catch {}
}
async function main() {
  const [type, begin, end, extra] = process.argv.slice(2)
  if (!Object.hasOwn(operations, type) || !begin || !end || extra !== undefined) {
    throw new Error('Usage: node scripts/workbench-preview-created-bills.mjs <shipment|allocation|purchase|afterSale|stock|purchaseApply> "YYYY-MM-DD HH:mm:ss" "YYYY-MM-DD HH:mm:ss"')
  }
  const config = readSyncConfig()
  const scope = syncScope(config)
  if (new URL(config.FOP_OPENAPI_BASE_URL).origin !== 'https://hyperzone.test.kdgalaxy.com'
    || scope.orgNumber !== 'hyperzone.test' || scope.companyId !== '100000' || scope.tenantId !== 'hyperzone.test') {
    throw new Error('Preview requires the configured HyperZone sandbox company')
  }
  const selection = { operation: 'bill-ids', orgNumber: scope.orgNumber, billType: type, startCreatetime: begin, endCreatetime: end }
  buildRequest(selection.operation, Object.fromEntries(Object.entries(selection).filter(([key]) => key !== 'operation')))
  const { KingdeeFopDataProvider } = syncRuntimeRequire(config)('fop-data/fop-kingdee.provider')
  const provider = new KingdeeFopDataProvider({ get: key => config[key] })
  const { query } = await prepareTimestampPagedExecution(config, scope, {
    getConnection: () => provider.getConnectionContext(),
    query: runQuery,
  })
  const directory = await query({ ...selection, saveResponse: true })
  if (!directory.report.success || !directory.data.ids.length) {
    console.log(JSON.stringify({ billType: type, stage: 'ids', ...directory.report, sourceCode: businessCode(directory) }))
    if (!directory.report.success) process.exitCode = 1
    return
  }
  await sleep(500)
  const ids = directory.data.ids.slice(0, 2)
  const result = await query({ operation: operations[type], orgNumber: scope.orgNumber, ids,
    pageNo: 1, pageSize: ids.length, ...detailWindow(type, begin, end), saveResponse: true })
  const byId = new Set(result.rows.map(row => row.id))
  const complete = result.report.success && result.data.lastPage === true && result.data.totalCount === ids.length
    && byId.size === ids.length && result.rows.length === ids.length && ids.every(id => byId.has(id))
    && result.rows.every(row => (row.org_id == null || row.org_id === scope.companyId)
      && (row.org_number == null || row.org_number === scope.orgNumber))
  console.log(JSON.stringify({ billType: type, matchingIds: directory.data.ids.length,
    requestedDetails: ids.length, returnedDetails: result.report.rowCount,
    detailStatus: result.report.httpStatus, complete, error: result.report.errorCategory, sourceCode: businessCode(result) }))
  if (!complete) process.exitCode = 1
}

main().catch(error => {
  console.error(error.message.startsWith('Usage:') || /^[a-z_]+$/.test(error.message) ? error.message : 'Sandbox preview failed')
  process.exitCode = 1
})
