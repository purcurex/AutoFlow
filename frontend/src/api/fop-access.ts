import type { BusinessScope } from './workbench-access'
export interface FopBinding { tenantId: string; userId: string }
export interface FopBindingDetails {
  employeeNumber?: string | null
  username: string; name: string; employeeRecordId: string; employeeMasterId: string
  departmentId: string; organizationId: string; verifiedAt: string
}
export interface FopEmployeeSelection { employeeId: string; membershipId: string; employeeNumber: string }
export interface FopBindingEmployee { employeeNumber?: string | null; id: string; masterId: string; membershipId: string; departmentId: string; name: string; username: string; state: 'active' | 'disabled' | 'unknown' }
export interface FopBindingEmployeePage { items: FopBindingEmployee[]; nextCursor: string | null; scopeVersion: string }
export async function getFopBindingEmployees(query: { cursor?: string; scopeVersion?: string } = {}): Promise<FopBindingEmployeePage> {
  const { default: api } = await import('./index')
  return api.get('/users/fop-employees', { params: query })
}
export async function bindFopEmployee(accountId: string, employeeId: string, membershipId: string, employeeNumber: string): Promise<import('./organization').EmployeeLogin> {
  const { default: api } = await import('./index')
  return api.put(`/users/${encodeURIComponent(accountId)}/kingdee-binding`, { employeeId, membershipId, employeeNumber })
}
export async function unbindFopEmployee(accountId: string): Promise<import('./organization').EmployeeLogin> {
  const { default: api } = await import('./index')
  return api.delete(`/users/${encodeURIComponent(accountId)}/kingdee-binding`)
}
export interface FopConnectionContext {
  subject: FopBinding
  username: string | null
  currentOrganization: { id: string; name: string }
  resources: ('orders' | 'receipts' | 'registrations' | 'freight')[]
}
export interface FopDataAccess {
  businessScope?: BusinessScope
  source?: 'mock' | 'fop'
  mode?: 'demo' | 'live'
  binding: FopBinding | null
  status: 'unbound' | 'not_configured' | 'ready' | 'unavailable' | 'denied'
}

export async function getFopDataAccess(): Promise<FopDataAccess> {
  const { default: api } = await import('./index')
  return api.get('/autoflow/integrations/fop/data-access')
}

export function fopAccessError(error: unknown, zh: boolean): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  const messages: Record<string, [string, string]> = {
    workbench_replica_not_initialized: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    workbench_replica_authorization_stale: ['当前数据授权已过期。请通过“同步数据”续验后重试；若 FOP 调用已暂停，请联系管理员。', 'Current data authorization has expired. Use Sync data to renew it; contact an administrator if FOP access is paused.'],
    workbench_snapshot_expired: ['初始化快照已过期。请再次点击初始化，创建新的快照。', 'The initialization snapshot has expired. Click Initialize again to create a new snapshot.'],
    workbench_replica_incomplete: ['本地工作台数据尚不完整，当前清单暂不可用。请联系管理员核对同步配置。', 'Local workbench data is incomplete. Contact an administrator to verify synchronization.'],
    workbench_replica_sync_not_configured: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    workbench_replica_export_revalidation_required: ['导出需要复核源数据授权，当前暂不可导出。请在源数据核验恢复后重试。', 'Export requires current source authorization verification. Retry when verification is available.'],
    fop_rma_not_configured: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    rma_type_conflict: ['售后类型存在冲突，请在 FOP 核对后刷新。', 'Conflicting after-sales types. Verify the records in FOP and refresh.'],
    fop_inventory_scope_required: ['客户范围较大，请关闭窗口，勾选备货订单后查询。', 'Select stock orders first to narrow the customer scope.'],
    fop_inventory_result_too_large: ['库存结果较多，请减少所选订单或指定单个客户后重试；本次未返回不完整结果。', 'Narrow the order or customer selection. No incomplete inventory result was returned.'],
    fop_inventory_filter_unverified: ['库存查询的客户范围未能核实，请稍后重试。', 'The customer scope could not be verified. Please retry later.'],
    stock_inventory_orders_changed: ['所选备货订单已变化或不可查看，请关闭库存窗口，刷新清单后重新勾选。', 'Selected stock orders changed or are unavailable. Close this window, refresh the list and select again.'],
    chart_access_denied: ['暂时无法查看此图表，请联系管理员。', 'This chart is unavailable. Contact an administrator.'],
    chart_details_denied: ['当前仅可查看统计汇总，如需明细请联系管理员。', 'Only summaries are available. Contact an administrator for details.'],
    business_access_disabled: ['当前账号尚未开通业务数据，请联系管理员。', 'Business data is not enabled for your account. Contact an administrator.'],
    business_scope_required: ['业务数据暂不可查看，请联系管理员。', 'Business data is unavailable. Contact an administrator.'],
    fop_binding_required: ['业务数据暂不可查看，请联系管理员。', 'Business data is unavailable. Contact an administrator.'],
    fop_employee_number_mismatch: ['工号缺失或已变化，请刷新人员目录后重新选择。', 'Employee number is missing or changed. Refresh the directory and select again.'],
    fop_employee_number_ambiguous: ['FOP 工号对应多个人员，请先核对人员档案。', 'This employee number matches multiple people. Check the FOP directory.'],
    fop_proxy_user_required: ['统一代理账号 ID-000005 不在金蝶应用代理用户名单中，请管理员核查配置。', 'Ask an administrator to verify shared proxy ID-000005 in the Kingdee application proxy users.'],
    fop_employee_directory_not_synced: ['员工目录尚未同步到本地，请管理员执行数据同步后重试。', 'Ask an administrator to synchronize the employee directory first.'],
    fop_employee_unavailable: ['金蝶员工账号不可用或状态无法核实，请核对当前数据中心的用户状态。', 'The Kingdee employee is unavailable or its current state cannot be verified.'],
    fop_api_not_authorized: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_employee_directory_not_configured: ['金蝶人员目录尚未接通，请核对目录接口的实际URL、API登记及应用授权。', 'Check the Kingdee employee directory URLs, API registration and application authorization.'],
    fop_supplier_contacts_not_configured: ['供应商联系人服务尚未接通，请在 FOP 联系供应商。', 'Supplier contacts are not connected yet. Contact the supplier in FOP.'],
    fop_reserved_customers_search_required: ['匹配客户过多或候选不完整，请输入更完整的客户名称或编码缩小查询范围。', 'Customer matches are too numerous or incomplete. Enter a more specific customer name or code.'],
    fop_source_rate_limited: ['FOP 接口额度已达限制，请在冷却结束后重试。', 'FOP request quota reached. Retry after the cooldown.'],
    fop_source_billing_blocked: ['FOP 接口调用权益已耗尽，请联系管理员处理。', 'FOP API entitlement exhausted. Contact an administrator.'],
    fop_rate_budget_unavailable: ['接口调用协调暂不可用，请稍后重试。', 'API admission is unavailable. Please retry later.'],
    fop_queries_paused: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_not_configured: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_summary_not_configured: ['部门汇总暂不可用，请联系管理员。', 'Department summaries are unavailable. Contact an administrator.'],
    fop_permission_denied: ['暂时无法查看这些数据，请联系管理员。', 'This data is unavailable to your account. Contact an administrator.'],
    fop_binding_changed: ['账号设置已更新，请刷新后重试。', 'Your account settings have changed. Refresh and try again.'],
    fop_unavailable: ['业务数据暂时无法加载，请稍后重试。', 'Business data is temporarily unavailable. Please retry later.'],
    fop_authentication_expired: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_feature_not_configured: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_mapping_required: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
    fop_fx_missing: ['部分运费缺少确认日的有效美元汇率，请维护金蝶历史汇率后重试。', 'Some freight costs have no valid historical US dollar exchange rate. Maintain the Kingdee rates and retry.'],
    fop_result_too_large: ['当前查询数据较多，请缩小日期范围后重试；本次未返回不完整统计。', 'Too much data for this query. Narrow the date range and retry. No partial totals were returned.'],
    fop_inventory_endpoint_unavailable: ['库存服务暂不可用，请联系管理员。', 'Inventory service is unavailable. Contact an administrator.'],
    fop_inventory_api_not_authorized: ['暂时无法访问库存服务，请联系管理员。', 'Inventory service access is unavailable. Contact an administrator.'],
    fop_inventory_material_missing: ['所选商品的库存信息暂不可查询，请联系管理员。', 'Inventory information for the selected products is unavailable. Contact an administrator.'],
    fop_inventory_scope_unavailable: ['暂时无法核实库存查看范围，请联系管理员。', 'Inventory access scope cannot be verified. Contact an administrator.'],
    fop_inventory_unavailable: ['库存查询暂不可用，请稍后重试。', 'Inventory is temporarily unavailable. Please retry later.'],
    fop_endpoint_not_published: ['业务数据暂不可用，请稍后重试或联系管理员。', 'Business data is unavailable. Retry later or contact an administrator.'],
  }
  const message = typeof code === 'string' ? messages[code] : undefined
  return message ? message[zh ? 0 : 1] : zh ? '数据加载失败，请稍后重试。' : 'Unable to load data. Please retry later.'
}

/** Only transient local read failures are eligible for bounded version-poll recovery. */
export function localQueryRetryDelay(cause: unknown): number | undefined {
  const error = cause as { status?:number; statusCode?: number; response?: { status?: number;data?:{code?:string} }; code?: string } | null
  const status = error?.statusCode ?? error?.status ?? error?.response?.status
  const code=error?.code??error?.response?.data?.code
  if(code&& !['local_data_changed','ECONNABORTED','ETIMEDOUT','ERR_NETWORK'].includes(code))return undefined
  if (status === 409) return 5000
  if (status === 429) return 60000
  if ([500,502,503,504].includes(status??0)||['ECONNABORTED','ETIMEDOUT','ERR_NETWORK'].includes(code??''))return 10000
  return undefined
}

export function localQueryError(error: unknown, zh: boolean): string {
  const retry = localQueryRetryDelay(error)
  if (retry === 5000) return zh ? '本地数据正在更新，请稍候；更新完成后自动重试。' : 'Local data is updating. The list will retry after publication.'
  if (retry === 60000) return zh ? '查询较频繁，请稍候；一分钟后自动重试。' : 'Too many queries. Retrying after one minute.'
  if (retry === 10000) return zh ? '本地查询暂时繁忙，稍后自动重试。' : 'Local queries are temporarily unavailable. Retrying shortly.'
  return fopAccessError(error, zh)
}
