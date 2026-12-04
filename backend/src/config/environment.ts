import { isValidAccountPassword, ACCOUNT_PASSWORD_MESSAGE } from '../common/account-password-policy'
const TRUE_VALUES = new Set(['true', '1', 'yes'])
import { workbenchMockEnabled } from '../modules/workbench-replica/workbench-mock'
import { ConfigService } from '@nestjs/config'

function enabled(value: unknown): boolean {
  return TRUE_VALUES.has(String(value ?? '').toLowerCase())
}

function requireValue(config: Record<string, unknown>, key: string): string {
  const value = String(config[key] ?? '').trim()
  if (!value) throw new Error(`${key} must be configured.`)
  return value
}

function requireHttpsUrl(config: Record<string, unknown>, key: string): string {
  const value = requireValue(config, key)
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${key} must be a valid URL.`)
  }
  if (url.protocol !== 'https:') throw new Error(`${key} must use HTTPS.`)
  return value
}

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  for (const key of ['FOP_KINGDEE_DEPARTMENT_MAP', 'FOP_KINGDEE_ORGANIZATION_NUMBERS', 'FOP_KINGDEE_WAREHOUSE_MAP', 'FOP_KINGDEE_STOCK_WAREHOUSE_CODE_MAP']) {
    if (!String(config[key] ?? '').trim()) continue
    let mapping: unknown
    try { mapping = JSON.parse(String(config[key])) } catch { throw Error(`${key} must be a JSON object of string mappings.`) }
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || Object.values(mapping).some(value => typeof value !== 'string')) throw Error(`${key} must be a JSON object of string mappings.`)
  }
  if (config.FOP_KINGDEE_SHARED_PROXY === 'true') {
    if (config.FOP_KINGDEE_LOCAL_ORGANIZATION !== 'true') throw Error('Shared FOP proxy requires local organization permissions.')
    if (requireValue(config, 'FOP_KINGDEE_USERNAME') !== 'limingsong' || config.FOP_OPENAPI_USERNAME && config.FOP_OPENAPI_USERNAME !== 'limingsong') throw Error('Shared FOP proxy must use ID-000005 (limingsong).')
    for (const key of ['FOP_KINGDEE_USER_ID','FOP_KINGDEE_TENANT_ID','FOP_REPLICA_TENANT_ID','FOP_REPLICA_COMPANY_ID']) requireValue(config,key)
    if (config.FOP_KINGDEE_TENANT_ID !== config.FOP_REPLICA_TENANT_ID) throw Error('Shared FOP proxy tenant mismatch.')
  }
  workbenchMockEnabled(new ConfigService(config))
  const nodeEnv = String(config.NODE_ENV ?? 'development')
  if(config.WORKBENCH_TIMESTAMP_WORKER_ENVIRONMENT!==undefined&&!['test','production'].includes(String(config.WORKBENCH_TIMESTAMP_WORKER_ENVIRONMENT)))throw Error('WORKBENCH_TIMESTAMP_WORKER_ENVIRONMENT must be test or production.')
  if(config.WORKBENCH_TIMESTAMP_ENVIRONMENT!==undefined&&!['test','production'].includes(String(config.WORKBENCH_TIMESTAMP_ENVIRONMENT)))throw Error('WORKBENCH_TIMESTAMP_ENVIRONMENT must be test or production.')
  if(config.WORKBENCH_TIMESTAMP_ENVIRONMENT==='production'&&nodeEnv!=='production')throw Error('Production synchronization requires NODE_ENV=production.')
  if(config.WORKBENCH_TIMESTAMP_WORKER_HEAP_MB!==undefined){const heap=Number(config.WORKBENCH_TIMESTAMP_WORKER_HEAP_MB);if(!Number.isInteger(heap)||heap<1024||heap>16384)throw Error('WORKBENCH_TIMESTAMP_WORKER_HEAP_MB must be an integer from 1024 to 16384.')}
  if (config.WORKBENCH_READ_MODE !== undefined && config.WORKBENCH_READ_MODE !== 'local') throw new Error('WORKBENCH_READ_MODE must be local; legacy live list passthrough has been removed.')
  if (config.WORKBENCH_TIMESTAMP_SYNC_ENABLED !== undefined && !['true', 'false'].includes(String(config.WORKBENCH_TIMESTAMP_SYNC_ENABLED))) throw new Error('WORKBENCH_TIMESTAMP_SYNC_ENABLED must be true or false.')
  if (config.WORKBENCH_SYNC_ENABLED !== undefined && !['true', 'false'].includes(String(config.WORKBENCH_SYNC_ENABLED))) throw new Error('WORKBENCH_SYNC_ENABLED must be true or false.')
  if (config.WORKBENCH_COLLECTED_ENABLED !== undefined && !['true', 'false'].includes(String(config.WORKBENCH_COLLECTED_ENABLED))) throw new Error('WORKBENCH_COLLECTED_ENABLED must be true or false.')
  if (config.WORKBENCH_AUTOMATIC_CALLS_ENABLED !== undefined && !['true', 'false'].includes(String(config.WORKBENCH_AUTOMATIC_CALLS_ENABLED))) throw new Error('WORKBENCH_AUTOMATIC_CALLS_ENABLED must be true or false.')

  if (nodeEnv === 'production') {
    const jwtSecret = requireValue(config, 'JWT_SECRET')
    if (jwtSecret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters in production.')

    for (const key of ['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE']) {
      requireValue(config, key)
    }
    if (enabled(config.DB_SYNCHRONIZE)) {
      throw new Error('DB_SYNCHRONIZE must remain false in production.')
    }
    if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASS) {
      throw new Error('SMTP_HOST, SMTP_USER, and SMTP_PASS must be configured in production.')
    }
  }

  if (enabled(config.ENABLE_ADMIN_BOOTSTRAP)) {
    requireValue(config, 'ADMIN_BOOTSTRAP_EMAIL')
    if (!isValidAccountPassword(config.ADMIN_BOOTSTRAP_PASSWORD)) throw new Error(`ADMIN_BOOTSTRAP_PASSWORD: ${ACCOUNT_PASSWORD_MESSAGE}`)
  }

  if (enabled(config.ALIBABA_1688_ENABLED)) {
    requireValue(config, 'ALIBABA_1688_APP_KEY')
    requireValue(config, 'ALIBABA_1688_APP_SECRET')
    requireValue(config, 'ALIBABA_1688_ACCESS_TOKEN')
    requireHttpsUrl(config, 'ALIBABA_1688_GATEWAY_URL')
  }

  return config
}
