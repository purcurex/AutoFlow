import { syncOverrun, automaticSlotExpired } from './manual-sync-policy'
const now=new Date('2026-12-04T03:10:00Z')
it('expires waiting work at ten minutes of a still-running cycle',()=>{
 expect(syncOverrun({lastStatus:'running',lastAttemptAt:'2026-12-04T03:00:01Z'},now)).toBe(false)
 expect(syncOverrun({lastStatus:'running',lastAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(true)
 expect(syncOverrun({lastStatus:'succeeded',lastAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(false)
})
it('skips stale automatic slots but retains current recovery backoff',()=>{
 expect(automaticSlotExpired({lastStatus:'succeeded',nextAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(true)
 expect(automaticSlotExpired({lastStatus:'failed',nextAttemptAt:'2026-12-04T03:00:00Z'},now)).toBe(false)
 expect(automaticSlotExpired({},now)).toBe(false)
})
