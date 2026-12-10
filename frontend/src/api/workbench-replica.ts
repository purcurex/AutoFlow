import {observePaginationRestart} from '@/utils/workbench-pagination-reset'
import { observeWorkbenchAuthorization } from '@/utils/retained-workbench'
import api from './index'
import {assertCurrentSession,captureSession,onSessionReset} from '@/utils/session'

export interface WorkbenchDataAvailability {
  mode: 'collected'; complete: false; coverage?: 'partial_customer_scan' | 'full_company_scan' | 'full_parent_scan'; capturedAt?: string; provesBusinessZero?: boolean; executionAvailable?: boolean; queueAvailable?: boolean; unclassifiedCount?: number; reason?: string; missingFields?: string[]; missingDatasets?: string[]
}
export interface WorkbenchReplicaSnapshot {
  dataVersions?: Record<string,string>
  resource?: string
  dataVersion?: string
  dataMode?: 'collected'
  complete?: boolean
  missingDatasets?: string[]
  readMode: 'local'
  datasetId: string
  revision: string
  sourceSyncedAt: string | null
}
export interface WorkbenchReplicaStatus {
  dataVersions?: Record<string,string>
  bootstrap?: {
    allowed: boolean; configured?: boolean; executable?: boolean; blockers?: string[]; missingConfiguration?: string[]
    resume?: { companyId: string; requestKey: string; state: string; errorCode: string | null } | null
  }
  capabilities?: {
    historicalImport: { implemented: boolean; executable: boolean; blockers: string[] }
    incrementalSync: { configured: boolean; executable: boolean; blockers: string[] }
  }
  dataMode?: 'mock' | 'fop' | 'collected'
  mockGeneratedAt?: string | null
  readMode: 'local' | 'live'
  collected?: { batchId: string; sourceAsOf: string | null; rowCount: number; pageCount: number; missingDatasets: string[] }
  state: 'collected' | 'not_initialized' | 'ready' | 'paused' | 'syncing' | 'failed'
  initialized: boolean
  sourceSyncedAt: string | null
  nextScheduledAt: string | null
  datasetId: string | null
  revision: string | null
  syncConfigured?: boolean
  automaticCallsEnabled?: boolean
  navigationMinIntervalSeconds?: number
  paused: boolean
}
export interface WorkbenchReplicaJob {
  id: string | null
  reason?: string
  state: 'blocked' | 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
  errorCode?: string
}
const base = '/workbench/replica'
export const getWorkbenchReplicaStatus = (signal?: AbortSignal): Promise<WorkbenchReplicaStatus> => api.get(`${base}/status`, { signal })
export const requestWorkbenchReplicaSync = (requestKey: string, signal: AbortSignal, trigger: 'manual' | 'navigation' = 'manual'): Promise<WorkbenchReplicaJob> => api.post(`${base}/sync`, { requestKey, ...(trigger === 'navigation' ? { trigger } : {}) }, { signal })
export const getWorkbenchReplicaJob = (id: string, signal: AbortSignal): Promise<WorkbenchReplicaJob> => api.get(`${base}/sync/${encodeURIComponent(id)}`, { signal })
export interface WorkbenchBootstrapResult { state: string; datasetId?: string; stage?: string; errorCode?: string | null }
export const configureWorkbenchReplica = (signal: AbortSignal): Promise<{companyId:string}> => api.post(`${base}/bootstrap/configure`, {}, { signal })
export const initializeWorkbenchReplica = (companyId: string, requestKey: string, signal: AbortSignal): Promise<WorkbenchBootstrapResult> => api.post(`${base}/bootstrap`, { companyId, requestKey }, { signal, timeout: 120_000 })

export interface CollectedSyncJob {
 id: string; state: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled'; cancellationReason?: string; sharedState?: 'running' | 'waiting' | 'completed' | 'failed' | 'unavailable'; errorCode?: string | null
 createdAt?: string; startedAt?: string; finishedAt?: string; scheduledAt?: string; requests?: number; publicationPending?: boolean; pendingProjection?: number
 entities: {entityCode: string; status: string; rows: number; changed: number; errorCode?: string | null}[]
}
export interface CollectedSyncStatus { allowed: boolean; enabled?: boolean; job?: CollectedSyncJob | null; scheduledState?: string; scheduledErrorCode?: string | null; nextAttemptAt?: string | null; sourceSyncedAt?: string | null }
export const getCollectedSyncStatus = (signal?: AbortSignal): Promise<CollectedSyncStatus> => api.get(`${base}/collected-sync`, { signal })
export const requestCollectedSync = (requestKey: string, signal?: AbortSignal): Promise<CollectedSyncJob> => api.post(`${base}/collected-sync`, { requestKey }, { signal })
export const getCollectedSyncJob = (id: string, signal?: AbortSignal): Promise<CollectedSyncJob> => api.get(`${base}/collected-sync/${encodeURIComponent(id)}`, { signal })
export interface WorkbenchQueryVersion { paginationResetVersion?: number; available: boolean; dataVersions?:Record<string,string>; version?: string; authorizationVersion?: string; revision?: string; publishing?: boolean; pollAfterMs: number }
let versionRequest: {promise:Promise<WorkbenchQueryVersion>;controller:AbortController}|undefined
onSessionReset(()=>{versionRequest?.controller.abort();versionRequest=undefined})
/** Share only in-flight local version checks. A consumer cannot cancel other readers. */
export function getWorkbenchQueryVersion(signal?:AbortSignal):Promise<WorkbenchQueryVersion>{
 const aborted=()=>new DOMException('Request aborted','AbortError')
 if(signal?.aborted)return Promise.reject(aborted())
 if(!versionRequest){
  const controller=new AbortController(),session=captureSession()
  const request={controller,promise:undefined as unknown as Promise<WorkbenchQueryVersion>}
  request.promise=api.get<WorkbenchQueryVersion,WorkbenchQueryVersion>(`${base}/local-version`,{signal:controller.signal})
   .then(value=>{assertCurrentSession(session);observeWorkbenchAuthorization(value);observePaginationRestart(value.paginationResetVersion);return value})
   .finally(()=>{if(versionRequest===request)versionRequest=undefined})
  versionRequest=request
 }
 const pending=versionRequest.promise
 if(!signal)return pending
 return new Promise((resolve,reject)=>{
  const cancel=()=>{signal.removeEventListener('abort',cancel);reject(aborted())}
  signal.addEventListener('abort',cancel,{once:true})
  pending.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel))
 })
}
