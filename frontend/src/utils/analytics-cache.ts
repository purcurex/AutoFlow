import { queryDataVersion } from './local-query-resource'
import { clearWorkbenchCounts } from './workbench-counts'
import { localQueryRetryDelay } from '@/api/fop-access'
import { assertCurrentSession, captureSession, onSessionReset } from './session'

export interface AnalyticsQueryOptions { force?: boolean }
interface CacheScope { cacheable: boolean; dataVersions?:Record<string,string>; version?: string; authorizationVersion?:string }
interface Entry { json: string; queriedAt: number; dataVersion?:string; stale?:boolean; attemptedAt?:number }
const MINUTE = 60_000
/** Daily daytime hours use UTC+8, including weekends, independent of browser timezone. */
export function analyticsInterval(now = Date.now()): number {
  const china = new Date(now + 8 * 60 * MINUTE), hour = china.getUTCHours()
  return (hour >= 9 && hour < 18 ? 30 : 120) * MINUTE
}
export function analyticsRefreshDelay(queriedAt: number, now = Date.now()): number {
  const china = new Date(now + 8 * 60 * MINUTE)
  const midnight = Date.UTC(china.getUTCFullYear(), china.getUTCMonth(), china.getUTCDate()) - 8 * 60 * MINUTE
  const boundaries = [9, 18, 24].map(hour => midnight + hour * 60 * MINUTE).filter(at => at > now)
  return Math.max(0, Math.min(queriedAt + analyticsInterval(now) - now, ...boundaries.map(at => at - now)))
}
const entries = new Map<string, Entry>()
const pending = new Map<string, Promise<unknown>>()
const pendingVersions = new Map<string, string|undefined>()
const metadata = new WeakMap<object, Entry>()
let scopeVersion = '', dataVersion = '', generation = 0
let scopeFlight: Promise<CacheScope> | undefined
export function clearAnalyticsCache() { generation++; entries.clear(); pending.clear(); pendingVersions.clear(); scopeVersion = ''; dataVersion=''; scopeFlight = undefined }
onSessionReset(clearAnalyticsCache)
export const analyticsQueriedAt = (value: unknown) => value && typeof value === 'object' ? metadata.get(value)?.queriedAt : undefined
export const analyticsIsStale = (value:unknown) => !!(value && typeof value==='object' && metadata.get(value)?.stale)
export const analyticsAttemptedAt = (value:unknown) => value && typeof value==='object' ? metadata.get(value)?.attemptedAt : undefined
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]))
  return value
}
function permissionFailure(cause:unknown){
 const e=cause as {statusCode?:number;response?:{status?:number;data?:{code?:string}};code?:string}
 return [401,403].includes(e?.statusCode??e?.response?.status??0)||['chart_scope_changed','timestamp_ownership_projection_pending'].includes(e?.code??e?.response?.data?.code??'')
}
async function scope(): Promise<CacheScope> {
  if (scopeFlight) return scopeFlight
  const session = captureSession()
  const flight = (async () => {
    const { getAnalyticsCacheScope } = await import('@/api/analytics-cache-scope')
    const result = await getAnalyticsCacheScope()
    assertCurrentSession(session)
    const version = result?.cacheable && result.version ? result.version : ''
    const countVersion=result?.dataVersions?.dashboard??version
    if(countVersion!==dataVersion){clearWorkbenchCounts();dataVersion=countVersion}
    const authorizationVersion=version?(result.authorizationVersion??version):''
    if (authorizationVersion !== scopeVersion) { generation++; entries.clear(); pending.clear(); pendingVersions.clear(); scopeVersion = authorizationVersion }
    return { cacheable: !!version, version, authorizationVersion, dataVersions:result?.dataVersions }
  })()
  scopeFlight = flight
  try { return await flight } catch(cause){if(permissionFailure(cause))clearAnalyticsCache();throw cause} finally { if (scopeFlight === flight) scopeFlight = undefined }
}
function copy<T>(entry: Entry): T {
  const value = JSON.parse(entry.json) as T
  if (value && typeof value === 'object') metadata.set(value, entry)
  return value
}
/** Same-session display only; analyticsQuery still validates current authorization. */
export function peekAnalyticsQuery<T>(endpoint:string,params:object):T|undefined {
 const key=JSON.stringify([captureSession(),scopeVersion,endpoint,canonical(params)])
 const entry=entries.get(key);return entry?copy<T>(entry):undefined
}
/** Only chart aggregates use this cache. Every reuse first validates current local authorization. */
export async function analyticsQuery<T>(endpoint: string, params: object, fetch: () => Promise<T>, options: AnalyticsQueryOptions = {}): Promise<T> {
  const session = captureSession(), access = await scope()
  assertCurrentSession(session)
  if (!access.cacheable) { const value = await fetch(); assertCurrentSession(session); return value }
  const dataRevision=queryDataVersion(access,endpoint,params)
  const revision = generation, key = JSON.stringify([session, access.authorizationVersion, endpoint, canonical(params)])
  const hit = entries.get(key)
  if (!options.force && hit && !hit.stale && hit.dataVersion===dataRevision && Date.now() - hit.queriedAt < analyticsInterval()) {
    entries.delete(key); entries.set(key, hit)
    return copy<T>(hit)
  }
  const existing = pending.get(key)
  if (!options.force && existing && pendingVersions.get(key)===dataRevision) { const entry = await existing as Entry; assertCurrentSession(session); return copy<T>(entry) }
  // Keep the last successful display during refresh.
  // The async closure checks its own identity after the first await.
  let request!: Promise<Entry>
  // eslint-disable-next-line prefer-const
  request = (async (): Promise<Entry> => {
    let value:T
    try { value=await fetch() } catch(cause) {
      assertCurrentSession(session)
      if(permissionFailure(cause)){clearAnalyticsCache();throw cause}
      // Revalidate current local permissions before returning any previous query result.
      if(hit && localQueryRetryDelay(cause) && Date.now()-hit.queriedAt<24*60*MINUTE){
        const current=await scope();assertCurrentSession(session)
        if(generation!==revision || current.authorizationVersion!==access.authorizationVersion)throw Object.assign(new Error('Chart authorization changed; reload'),{code:'chart_scope_changed'})
        const fallback={...hit,stale:true,attemptedAt:Date.now()}
        if(pending.get(key)===request)entries.set(key,fallback)
        return fallback
      }
      throw cause
    }
    assertCurrentSession(session)
    const current = await scope()
    assertCurrentSession(session)
    if (generation !== revision || current.authorizationVersion !== access.authorizationVersion) throw Object.assign(new Error('Chart authorization changed; reload'), { code: 'chart_scope_changed' })
    // Publish only the newest request, but each caller owns its response and failure.
    // Refreshing another instance must not replace or delay this chart's result.
    const entry = { json: JSON.stringify(value), queriedAt: Date.now(), dataVersion: dataRevision }
    if (pending.get(key) === request && queryDataVersion(current,endpoint,params)===dataRevision) {
      entries.delete(key)
      if (entry.json.length <= 4_000_000) entries.set(key, entry)
      let size = [...entries.values()].reduce((sum, e) => sum + e.json.length, 0)
      while (entries.size > 64 || size > 4_000_000) {
        const oldest = entries.keys().next().value!
        size -= entries.get(oldest)!.json.length; entries.delete(oldest)
      }
    }
    return entry
  })()
  pending.set(key, request);pendingVersions.set(key,dataRevision)
  try { return copy<T>(await request) } finally { if (pending.get(key) === request) {pending.delete(key);pendingVersions.delete(key)} }
}
