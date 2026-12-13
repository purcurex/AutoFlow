import {beforeEach,expect,it,vi} from 'vitest'
import {invalidateSession} from '@/utils/session'
import {sharedWorkbenchSync as sync} from '@/composables/sharedWorkbenchSync'
import {getCollectedSyncStatus,requestCollectedSync,getCollectedSyncJob} from '@/api/workbench-replica'
vi.mock('@/api/workbench-replica',()=>({getCollectedSyncStatus:vi.fn(),requestCollectedSync:vi.fn(),getCollectedSyncJob:vi.fn()}))
const job=(id:string,state:'running'|'pending'|'succeeded'|'failed')=>({id,state,entities:[]})
beforeEach(()=>{invalidateSession();vi.resetAllMocks();vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:null})})
it.each(['running','pending'] as const)('follows an already %s global task without submitting or forcing a local refresh',async state=>{
 vi.mocked(getCollectedSyncStatus).mockResolvedValue({allowed:true,enabled:true,job:job('automatic',state)})
 expect(await sync.request()).toBe(false)
 const message=sync.notice.value
 for(let i=0;i<10;i++)expect(await sync.request()).toBe(false)
 expect(sync.job.value?.id).toBe('automatic');expect(sync.notice.value).toBe(message)
 expect(getCollectedSyncStatus).toHaveBeenCalledTimes(1);expect(requestCollectedSync).not.toHaveBeenCalled()
})
it('shares submission across callers and keeps the same task after repeated clicks',async()=>{
 let resolve!:(v:any)=>void
 vi.mocked(requestCollectedSync).mockImplementation(()=>new Promise(r=>resolve=r))
 const first=sync.request();await vi.waitFor(()=>expect(requestCollectedSync).toHaveBeenCalledTimes(1))
 expect(await sync.request()).toBe(false);expect(sync.notice.value).toBe('starting')
 resolve(job('one','running'));expect(await first).toBe(true)
 expect(await sync.request()).toBe(false);expect(sync.notice.value).toBe('syncing')
 expect(requestCollectedSync).toHaveBeenCalledTimes(1)
})
it.each(['succeeded','failed'] as const)('allows the next manual task only after %s is confirmed',async state=>{
 vi.mocked(requestCollectedSync).mockResolvedValueOnce(job('one','running')).mockResolvedValueOnce(job('two','pending'))
 await sync.request();vi.mocked(getCollectedSyncJob).mockResolvedValue(job('one',state));await sync.poll()
 expect(sync.syncing.value).toBe(false)
 await sync.request();expect(sync.job.value?.id).toBe('two');expect(requestCollectedSync).toHaveBeenCalledTimes(2)
})
it('does not reset task feedback or resubmit when monitoring is temporarily unavailable',async()=>{
 vi.mocked(requestCollectedSync).mockResolvedValue(job('one','running'));await sync.request()
 vi.mocked(getCollectedSyncJob).mockRejectedValue(Error('network'));await sync.poll()
 const message=sync.notice.value
 await sync.request();expect(sync.notice.value).toBe(message);expect(sync.job.value?.id).toBe('one');expect(requestCollectedSync).toHaveBeenCalledTimes(1)
})
it('does not publish an old-account response after logout',async()=>{
 let resolve!:(v:any)=>void
 vi.mocked(requestCollectedSync).mockImplementation(()=>new Promise(r=>resolve=r))
 const pending=sync.request();await vi.waitFor(()=>expect(requestCollectedSync).toHaveBeenCalledOnce())
 invalidateSession();resolve(job('old','running'));expect(await pending).toBe(false)
 expect(sync.job.value).toBeUndefined();expect(sync.notice.value).toBe('');expect(sync.syncing.value).toBe(false)
})
