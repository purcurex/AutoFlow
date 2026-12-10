import { localQueryResource, queryDataVersion } from './local-query-resource'
import type { WorkbenchQueryVersion } from '@/api/workbench-replica'
import { assertCurrentSession, captureSession, onSessionReset } from './session'
import { applyWorkbenchDelta } from './workbench-list-delta'

interface Entry { json: string; resourceVersion: string }
interface LocalPage { replica?: { readMode?: string; revision?: string; dataVersions?:Record<string,string>; resource?:string; dataVersion?:string }; dataAvailability?: { queueAvailable?: boolean; missingDatasets?: string[] } }
const entries = new Map<string, Entry>()
const pending = new Map<string, Promise<Entry>>()
const controllers = new Set<AbortController>()
const maxCharacters = 16_000_000, maxPages = 24
let characters = 0, generation = 0, authorization = ''
let scopeFlight: Promise<WorkbenchQueryVersion> | undefined

/** Local business mutations and account/scope changes invalidate every retained list. */
export function clearWorkbenchLists() {
  generation++; entries.clear(); characters = 0; pending.clear(); authorization = ''; scopeFlight = undefined
  for (const controller of controllers) controller.abort()
  controllers.clear()
}
onSessionReset(clearWorkbenchLists)

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => key !== 'refresh' && item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
  return value
}
function remove(key: string) { characters -= entries.get(key)?.json.length ?? 0; entries.delete(key) }
function remember(key: string, entry: Entry) {
  remove(key)
  if (entry.json.length > maxCharacters) return
  // Retain bounded baselines until publication; every reuse still validates live access/version.
  entries.set(key, entry); characters += entry.json.length
  while (entries.size > maxPages || characters > maxCharacters) remove(entries.keys().next().value!)
}
function denied(error: unknown) {
  const e = error as { statusCode?: number; code?: string }
  return [401, 403].includes(e?.statusCode ?? 0) || ['business_scope_changed', 'timestamp_ownership_projection_pending'].includes(e?.code ?? '')
}
async function scope() {
  if (scopeFlight) return scopeFlight
  const session = captureSession()
  const flight = (async () => {
    const { getWorkbenchQueryVersion } = await import('@/api/workbench-replica')
    const access = await getWorkbenchQueryVersion()
    assertCurrentSession(session)
    const next = access?.available ? access.version ?? '' : ''
    const nextAuthorization = access?.available ? access.authorizationVersion ?? next : ''
    if (nextAuthorization !== authorization) { entries.clear(); characters = 0; authorization = nextAuthorization }
    return access
  })()
  scopeFlight = flight
  try { return await flight } catch (error) { if (denied(error)) clearWorkbenchLists(); throw error }
  finally { if (scopeFlight === flight) scopeFlight = undefined }
}
function consumer<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('List request cancelled', 'AbortError'))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    promise.then(value => { if (!signal.aborted) resolve(value) }, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

/** Reuse only after a fresh local authorization/version check. Never invokes FOP sync. */
export async function workbenchListQuery<T>(endpoint: string, params: object & { refresh?: boolean }, fetch: (signal?: AbortSignal, headers?: Record<string,string>) => Promise<T>, signal?: AbortSignal, validate?: (page:T)=>void): Promise<T> {
  const session = captureSession(), access = await consumer(scope(), signal)
  assertCurrentSession(session)
  if (!access?.available || !access.version) {
    const value = await fetch(signal); assertCurrentSession(session); validate?.(value); return value
  }
  const epoch = generation, key = JSON.stringify([session, access.authorizationVersion ?? access.version, endpoint, canonical(params)])
  const dataVersion=queryDataVersion(access,endpoint,params)!, resource=localQueryResource(endpoint,params)
  const requestKey = JSON.stringify([key, dataVersion])
  const hit = entries.get(key)
  if (!params.refresh && hit?.resourceVersion === dataVersion) {
    entries.delete(key); entries.set(key, hit)
    const result=JSON.parse(hit.json)
    // A publication in an unrelated resource needs no list query; acknowledge its checked revision.
    if(result.replica)result.replica={...result.replica,revision:access.revision,resource,dataVersion}
    return result as T
  }
  const running = pending.get(requestKey)
  if (!params.refresh && running) {
    const result = await consumer(running, signal); assertCurrentSession(session)
    return JSON.parse(result.json) as T
  }
  const controller = new AbortController(); controllers.add(controller)
  let request!: Promise<Entry>
  // Each request owns its result; an older read cannot replace a manual refresh.
  // eslint-disable-next-line prefer-const
  request = (async () => {
    const baseline = hit ? JSON.parse(hit.json) : undefined
    const headers: Record<string,string> = { 'X-Workbench-Delta': '1', ...(baseline?.listToken ? { 'X-Workbench-Base': baseline.listToken } : {}) }
    const response = await fetch(controller.signal, headers)
    let value = applyWorkbenchDelta(baseline, response)
    if (value === undefined) {
      // Eviction, a proxy or a mismatched base may require one full current-page recovery.
      value = applyWorkbenchDelta(undefined, await fetch(controller.signal, { 'X-Workbench-Delta': '1' }))
      if (value === undefined) throw new Error('Invalid local list delta')
    }
    validate?.(value)
    assertCurrentSession(session)
    const current = await scope()
    assertCurrentSession(session)
    if (!current?.available || (current.authorizationVersion ?? current.version) !== (access.authorizationVersion ?? access.version)) {
      throw Object.assign(new Error('Local permissions changed; reload'), { statusCode: 403, code: 'business_scope_changed' })
    }
    const page = value as LocalPage
    const responseVersion=resource?page?.replica?.dataVersions?.[resource]:undefined
    if(page?.replica)page.replica={...page.replica,resource,dataVersion:responseVersion??(page.replica.revision===access.revision?dataVersion:undefined)}
    const entry = { json: JSON.stringify(value), resourceVersion:dataVersion }
    if (epoch === generation && queryDataVersion(current,endpoint,params) === dataVersion && pending.get(requestKey) === request
      && page?.replica?.readMode === 'local' && (responseVersion ? responseVersion === dataVersion : page.replica.revision === access.revision)
      && page.dataAvailability?.queueAvailable !== false && !page.dataAvailability?.missingDatasets?.length) remember(key, entry)
    return entry
  })()
  pending.set(requestKey, request)
  const settled = request.catch(error => { if (denied(error)) clearWorkbenchLists(); throw error }).finally(() => {
    controllers.delete(controller)
    if (pending.get(requestKey) === request) pending.delete(requestKey)
  })
  const result = await consumer(settled, signal)
  assertCurrentSession(session)
  return JSON.parse(result.json) as T
}
