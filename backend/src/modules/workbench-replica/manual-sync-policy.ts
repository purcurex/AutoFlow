import { createHash } from 'node:crypto'
type State = Record<string, any>
type Query = { query: (sql: string, args: any[]) => Promise<any> }

/** The database execution lock, not a stale running flag, proves a live worker. */
export async function hasSyncExecution(q: Query, batch: State): Promise<boolean> {
 const key = `timestamp-scheduled:${batch.tenant_id}:${batch.company_id}`
 const [row] = await q.query(`SELECT EXISTS (
  SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND objsubid=1
  AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
  AND classid=((hashtextextended($1,0) >> 32) & 4294967295)::oid
  AND objid=(hashtextextended($1,0) & 4294967295)::oid
 ) AS active`, [key])
 return row?.active === true
}

/** Stable compatibility ID for a cycle started by the preceding worker version. */
export function sharedSyncId(batchId: string, state: State): string {
 if (state.activeJobId) return state.activeJobId
 const hex = createHash('sha256').update(`${batchId}:${state.lastAttemptAt}`).digest('hex')
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`
}
export function sharedSyncRow(batchId: string, state: State): State {
 return { id: sharedSyncId(batchId,state), batch_id: batchId, state: state.lastStatus,
  created_at: state.lastAttemptAt, started_at: state.lastAttemptAt,
  finished_at: state.lastStatus === 'running' ? null : state.lastFinishedAt, result: state }
}
/** Expired automatic slots are skipped; manual starts never inherit their deadline. */
export function automaticSlotExpired(state: State, now: Date): boolean {
 return !['failed','running'].includes(state.lastStatus) && now.getTime() - Date.parse(state.nextAttemptAt) >= 10 * 60_000
}

/** A worker that never claims a start intent must not leave the UI starting forever. */
export async function expireSyncStarts(q: Query, batchId: string, now: Date) {
 return q.query(`UPDATE hz_fop_manual_sync_requests SET state='failed',finished_at=$2,
  result=result||'{"errorCode":"timestamp_worker_start_timeout"}'::jsonb
  WHERE batch_id=$1 AND state='pending' AND not_before <= $2::timestamptz-interval '10 minutes'`,[batchId,now])
}
