import { createHash } from 'node:crypto'
import { canonicalPayloadDigest } from './canonical-payload-digest'
const legacy=(v:any):string=>v&&typeof v==='object'?(Array.isArray(v)?'['+v.map(legacy).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+legacy(v[k])).join(',')+'}'):JSON.stringify(v)
it.each([
 null,true,0,-0,'中😀\\"\n',[],{},
 {z:[1,null,undefined,{z:3,a:'first'}],a:undefined},
 Array(1).concat([undefined,NaN,Infinity,-Infinity,new Date('2026-12-09T00:00:00Z')]),
 Array.from({length:501},(_,id)=>({id,raw:{id:String(id),items:Array.from({length:8},(_,line)=>({line,description:'中文商品'.repeat(90)}))}})),
])('preserves the existing persisted canonical digest %#',value=>{
 expect(canonicalPayloadDigest(value)).toBe(createHash('sha256').update(legacy(value)).digest('hex'))
})
it('remains insensitive to object key order and sensitive to array membership, order and deletion',()=>{
 expect(canonicalPayloadDigest({b:2,a:1})).toBe(canonicalPayloadDigest({a:1,b:2}))
 const source={oldParent:'1',newParent:'2',lines:['1','2']}
 for(const changed of [{...source,newParent:'3'},{...source,lines:['2','1']},{...source,lines:['1']}])expect(canonicalPayloadDigest(changed)).not.toBe(canonicalPayloadDigest(source))
})
