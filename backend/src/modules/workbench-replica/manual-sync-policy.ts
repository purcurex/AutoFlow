export const SYNC_QUEUE_MAX_AGE_MS = 10 * 60_000
type State = Record<string, any>
export function syncOverrun(state: State, now: Date): boolean {
 return state.lastStatus === 'running' && now.getTime() - Date.parse(state.lastAttemptAt) >= SYNC_QUEUE_MAX_AGE_MS
}
export function automaticSlotExpired(state: State, now: Date): boolean {
 return !['failed','running'].includes(state.lastStatus) && now.getTime() - Date.parse(state.nextAttemptAt) >= SYNC_QUEUE_MAX_AGE_MS
}
/** Caller holds the company manual-sync advisory lock. Running work is never cancelled. */
export async function expireManualQueue(q:{query:(sql:string,args:any[])=>Promise<any>},batchId:string,now:Date,overrunStartedAt?:string){
 return q.query(`UPDATE hz_fop_manual_sync_requests SET state='cancelled',finished_at=$2,
 result=result||$4::jsonb WHERE batch_id=$1 AND state='pending'
 AND ($3::boolean OR not_before <= $2::timestamptz-interval '10 minutes') RETURNING id`,
 [batchId,now,!!overrunStartedAt,JSON.stringify({cancellationReason:overrunStartedAt?'sync_overrun':'queue_expired',...(overrunStartedAt?{runStartedAt:overrunStartedAt}:{})})])
}
