import { localReadVersion } from './local-read-version'
const batch=()=>({id:'b',source_as_of:'2026-12-01',metadata:{localReadRevision:4,timestampSync:{orders:{state:'applied',publishedWatermark:'one'}},entityCaptures:{orders:{capturedAt:'one'}}}})
it('does not invalidate published reads for capture progress or pending watermarks',()=>{
 const before=batch(),after=batch();after.metadata.timestampSync.orders={state:'capturing',publishedWatermark:'two'}
 expect(localReadVersion(after)).toBe(localReadVersion(before))
})
it('invalidates after committed publication and other local capture updates',()=>{
 const before=batch(),after=batch();after.metadata.localReadRevision++
 expect(localReadVersion(after)).not.toBe(localReadVersion(before))
 after.metadata.localReadRevision--;after.metadata.entityCaptures.orders.capturedAt='two'
 expect(localReadVersion(after)).not.toBe(localReadVersion(before))
})
it('keeps legacy published watermarks while ignoring pending capture metadata',()=>{
 const before:any=batch();delete before.metadata.localReadRevision
 const after=structuredClone(before);after.metadata.timestampSync.orders.state='capturing';after.metadata.timestampSync.orders.runId='pending'
 expect(localReadVersion(after)).toBe(localReadVersion(before))
 after.metadata.timestampSync.orders.publishedWatermark='two';expect(localReadVersion(after)).not.toBe(localReadVersion(before))
})
