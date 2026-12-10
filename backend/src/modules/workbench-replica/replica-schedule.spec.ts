import { nextReplicaSync, dueReplicaSync, manualReplicaSyncAt } from './replica-schedule'
const d=(s:string)=>new Date(`2026-12-04T${s}+08:00`)
describe('Beijing company synchronization schedule',()=>{
 it.each([['07:59:59','08:00:00'],['08:00:00','09:00:00'],['19:30:00','20:00:00'],['20:00:00','00:00:00'],['00:00:00','04:00:00']])('next automatic slot %s -> %s',(a,b)=>expect(nextReplicaSync(d(a))).toEqual(b<a?new Date(+d(b)+86400000):d(b)))
 it('coalesces missed automatic slots',()=>expect(dueReplicaSync(d('11:43:00'),d('10:00:00'))).toEqual(d('11:00:00')))
 it('has 15 slots daily, including weekends',()=>{let t=d('00:00:00');const end=new Date(+t+86400000);let count=0;while(t<end){count++;t=nextReplicaSync(t)}expect(count).toBe(15)})
 it.each([{}, {lastAttemptAt:d('15:54:00').toISOString()}, {lastStatus:'failed',nextAttemptAt:d('17:00:00').toISOString()}])('manual trigger is immediately eligible regardless of prior schedule: %s',previous=>expect(manualReplicaSyncAt(previous,d('15:55:00'))).toEqual(d('15:55:00')))
})
