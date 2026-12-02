import { readSyncConfig, syncScope, syncRuntimeRequire } from './workbench-sync-runtime.mjs'
import { confirmedFopOrigin } from './fop-confirmed-origin.mjs'
import { getToken } from './fop-openapi-smoke.mjs'
import { runQuery } from './fop-workbench-openapi.mjs'

const operations = [
  [null, 'order-list'], ['shipment', 'dispatch'], ['allocation', 'allocation'],
  ['purchase', 'purchase'], ['purchaseApply', 'purchase-requisition'], ['afterSale', 'rma'],
  ['stock', 'stock'], ['deliveryNotice', 'delivery-notice'], ['receiptNotice', 'receipt-notice'],
  ['inbound', 'inbound'], ['outbound', 'outbound-list'], ['receipt', 'receipt'],
  ['payment', 'payment'], ['receiptAdjustment', null], ['customer', 'customer-registrations'],
]
const modificationFilters = new Set(['allocation', 'dispatch', 'delivery-notice'])
const creationFilters = new Set(['allocation', 'purchase', 'stock', 'purchase-requisition',
  'receipt', 'inbound', 'outbound-list', 'receipt-notice', 'payment', 'delivery-notice'])
const sandbox = 'https://hyperzone.test.kdgalaxy.com'
const config = readSyncConfig()
const scope = syncScope(config)
const [, , startModifytime, endModifytime] = process.argv
const wallTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
if (!wallTime.test(startModifytime ?? '') || !wallTime.test(endModifytime ?? '') || startModifytime >= endModifytime)
  throw Error('probe_requires_start_and_end_in_utc8')
if (confirmedFopOrigin(config) !== sandbox || config.FOP_QUERIES_PAUSED === 'true')
  throw Error('sandbox_probe_unavailable')

const requests = { auth: 0, directory: 0, detail: 0 }
const cap = { auth: 1, directory: 15, detail: 14 }
let stopReason
const { fopBudgetedFetch } = syncRuntimeRequire(config)('fop-data/fop-rate-limit')
const admittedFetch = fopBudgetedFetch({ get: key => config[key] }, async (url, init) => {
  const target = new URL(url)
  if (target.origin !== sandbox || stopReason) throw Error('sandbox_probe_stopped')
  const kind = target.pathname.endsWith('/getToken') ? 'auth'
    : /\/(bill-ids\/query|fulfillment-orders\/ids)$/.test(target.pathname) ? 'directory' : 'detail'
  if (requests[kind] >= cap[kind]) throw Error('sandbox_probe_budget_exhausted')
  requests[kind]++
  return fetch(url, init)
})
const transport = async (url, init) => {
  const response = await admittedFetch(url, init)
  if ([401, 403, 429, 503].includes(response.status))
    stopReason = response.headers.get('x-fop-admission') || `http_${response.status}`
  return response
}

function outcome(result) {
  let code
  try {
    const value = String(JSON.parse(result.raw)?.errorCode ?? '')
    if (/^\d{1,12}$/.test(value)) code = value
  } catch {}
  return { http: result.report.httpStatus, error: result.report.errorCategory, code }
}

try {
  config.FOP_OPENAPI_ACCESS_TOKEN = await getToken(config, transport)
  const window = { startModifytime, endModifytime }
  for (const [billType, operation] of operations) {
    if (stopReason) break
    const directory = await runQuery(config, {
      operation: billType ? 'bill-ids' : 'fulfillment-ids',
      ...(billType ? { billType } : {}), orgNumber: scope.orgNumber, ...window, saveResponse: true,
    }, transport)
    const ids = directory.data?.ids?.slice(0, 2) ?? []
    const result = { billType: billType ?? 'fulfillment', directory: outcome(directory), count: directory.data?.ids?.length ?? null }
    if (!operation) result.detail = 'retired'
    else if (!stopReason && ids.length) {
      const args = {
        operation, orgNumber: scope.orgNumber, ids, pageNo: 1, pageSize: ids.length, saveResponse: true,
        ...(modificationFilters.has(operation) ? window : {}),
        ...(creationFilters.has(operation) ? { startTime: '1970-01-01 00:00:00', endTime: endModifytime } : {}),
        ...(operation === 'customer-registrations' ? { orgId: scope.companyId, orgName: config.FOP_REPLICA_ORG_NAME || '杭州华智云服科技有限公司' } : {}),
      }
      try {
        const detail = await runQuery(config, args, transport)
        const returned = new Set(detail.rows.map(row => row.id))
        result.detail = { ...outcome(detail), requested: ids.length, returned: detail.report.rowCount,
          exact: detail.rows.length === ids.length && ids.every(id => returned.has(id)) }
      } catch (error) { result.detail = { error: error.category ?? 'local_request_rejected' } }
    }
    console.log(JSON.stringify(result))
  }
} catch (error) {
  process.exitCode = 1
  const authFailure = /^Token acquisition failed: HTTP (\d{3}), code ([a-zA-Z0-9_.-]{1,32})$/.exec(error.message)
  stopReason ??= authFailure ? `auth_http_${authFailure[1]}_code_${authFailure[2]}`
    : error.message.startsWith('FOP network/TLS/') ? 'network_tls_timeout_or_redirect' : 'probe_failed'
} finally {
  console.log(JSON.stringify({ requests, stopReason }))
}
