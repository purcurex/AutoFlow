import {beforeEach,expect,it,vi} from 'vitest'
import {getWorkbenchQueryVersion} from '@/api/workbench-replica'
import {invalidateSession} from '@/utils/session'
const {get}=vi.hoisted(()=>({get:vi.fn()}))
vi.mock('@/api/index',()=>({default:{get}}))
const result={available:true,version:'v1',pollAfterMs:60000}
beforeEach(()=>{invalidateSession();get.mockReset()})
it('coalesces overlapping checks but always checks again after completion',async()=>{
 let done!:(v:unknown)=>void;get.mockImplementation(()=>new Promise(r=>done=r))
 const a=getWorkbenchQueryVersion(),b=getWorkbenchQueryVersion();expect(get).toHaveBeenCalledTimes(1)
 done(result);expect(await a).toEqual(result);expect(await b).toEqual(result)
 get.mockResolvedValue(result);await getWorkbenchQueryVersion();expect(get).toHaveBeenCalledTimes(2)
})
it('aborting one consumer does not cancel another consumer',async()=>{
 let done!:(v:unknown)=>void;get.mockImplementation(()=>new Promise(r=>done=r))
 const controller=new AbortController(),a=getWorkbenchQueryVersion(controller.signal),b=getWorkbenchQueryVersion()
 const rejection=expect(a).rejects.toMatchObject({name:'AbortError'});controller.abort();await rejection
 expect(get.mock.calls[0][1].signal.aborted).toBe(false);done(result);expect(await b).toEqual(result)
})
it('discards an old-session response and isolates the next account',async()=>{
 let done!:(v:unknown)=>void;get.mockImplementationOnce(()=>new Promise(r=>done=r))
 const old=getWorkbenchQueryVersion(),rejection=expect(old).rejects.toThrow('Session changed')
 invalidateSession();expect(get.mock.calls[0][1].signal.aborted).toBe(true)
 get.mockResolvedValue({...result,version:'v2'});expect((await getWorkbenchQueryVersion()).version).toBe('v2')
 done(result);await rejection
})
it('does not cache errors or start a request for an aborted consumer',async()=>{
 get.mockRejectedValueOnce(Error('offline'));await expect(getWorkbenchQueryVersion()).rejects.toThrow('offline')
 get.mockResolvedValue(result);expect(await getWorkbenchQueryVersion()).toEqual(result)
 const c=new AbortController();c.abort();await expect(getWorkbenchQueryVersion(c.signal)).rejects.toMatchObject({name:'AbortError'});expect(get).toHaveBeenCalledTimes(2)
})
