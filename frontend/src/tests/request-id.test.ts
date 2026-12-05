import {afterEach,expect,it,vi} from 'vitest'
import {createRequestId} from '@/utils/request-id'
afterEach(()=>vi.unstubAllGlobals())
it('generates RFC4122 v4 id on LAN HTTP where randomUUID is unavailable',()=>{
 vi.stubGlobal('crypto',{getRandomValues:(bytes:Uint8Array)=>{bytes.fill(255);return bytes}})
 expect(createRequestId()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
})
it('uses the platform generator on HTTPS',()=>{vi.stubGlobal('crypto',{randomUUID:()=> 'fixed-secure-id'});expect(createRequestId()).toBe('fixed-secure-id')})
