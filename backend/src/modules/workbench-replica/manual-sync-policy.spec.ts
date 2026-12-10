import { expireSyncStarts, hasSyncExecution, sharedSyncId, sharedSyncRow, automaticSlotExpired } from './manual-sync-policy'
it('requires the real company execution lock, not elapsed time or a running flag', async()=>{
 const q={query:jest.fn().mockResolvedValue([{active:false}])}
 expect(await hasSyncExecution(q,{tenant_id:'t',company_id:'c'})).toBe(false)
 expect(q.query.mock.calls[0][1]).toEqual(['timestamp-scheduled:t:c'])
 q.query.mockResolvedValue([{active:true}]);expect(await hasSyncExecution(q,{tenant_id:'t',company_id:'c'})).toBe(true)
})
it('has a stable shared receipt for automatic and legacy cycles',()=>{
 const state={lastAttemptAt:'2026-12-10T07:55:00Z',lastStatus:'running'}
 expect(sharedSyncId('batch',state)).toEqual(sharedSyncId('batch',state))
 expect(sharedSyncId('batch',state)).not.toEqual(sharedSyncId('other',state))
 expect(sharedSyncRow('batch',{...state,activeJobId:'job'})).toMatchObject({id:'job',state:'running',finished_at:null})
})
it('skips stale automatic slots but retains current recovery backoff',()=>{
 const now=new Date('2026-12-04T03:10:00Z')
 expect(automaticSlotExpired({lastStatus:'succeeded',nextAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(true)
 expect(automaticSlotExpired({lastStatus:'failed',nextAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(false)
})

it('expires unclaimed startup intents without cancelling running work',async()=>{
 const q={query:jest.fn().mockResolvedValue([])},now=new Date()
 await expireSyncStarts(q,'batch',now)
 expect(q.query.mock.calls[0][0]).toContain("state='pending'")
 expect(q.query.mock.calls[0][0]).toContain('timestamp_worker_start_timeout')
 expect(q.query.mock.calls[0][1]).toEqual(['batch',now])
})
