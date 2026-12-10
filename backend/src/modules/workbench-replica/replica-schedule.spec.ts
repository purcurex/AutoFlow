import { nextReplicaSync, dueReplicaSync, manualReplicaSyncAt } from './replica-schedule'
const d=(s:string)=>new Date(`2026-12-04T${s}+08:00`)
describe('Beijing company synchronization schedule',()=>{
 it.each([['07:59:59','08:00:00'],['08:00:00','09:00:00'],['19:30:00','20:00:00'],['20:00:00','00:00:00'],['00:00:00','04:00:00']])('next automatic slot %s -> %s',(a,b)=>expect(nextReplicaSync(d(a))).toEqual(b<a?new Date(+d(b)+86400000):d(b)))
 it('coalesces missed automatic slots',()=>expect(dueReplicaSync(d('11:43:00'),d('10:00:00'))).toEqual(d('11:00:00')))
 it('has 15 slots daily, including weekends',()=>{let t=d('00:00:00');const end=new Date(+t+86400000);let count=0;while(t<end){count++;t=nextReplicaSync(t)}expect(count).toBe(15)})
 it('joins the upcoming automatic slot within ten minutes, including its boundary',()=>{expect(manualReplicaSyncAt({},d('10:50:00'))).toEqual(d('11:00:00'));expect(manualReplicaSyncAt({},d('19:54:00'))).toEqual(d('20:00:00'))})
 it('starts a short merge window when idle, or waits ten minutes from last start',()=>{expect(manualReplicaSyncAt({},d('10:10:00'))).toEqual(d('10:10:03'));expect(manualReplicaSyncAt({lastAttemptAt:d('10:03:00').toISOString()},d('10:07:00'))).toEqual(d('10:13:00'))})
 it('never bypasses a failed source backoff',()=>expect(manualReplicaSyncAt({lastStatus:'failed',nextAttemptAt:d('11:00:00').toISOString()},d('10:07:00'))).toEqual(d('11:00:00')))
})
