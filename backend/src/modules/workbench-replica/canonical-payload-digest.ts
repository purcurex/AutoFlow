import { createHash } from 'node:crypto'

/** Hash the existing sorted-key encoding without materializing the whole document/page. */
export function canonicalPayloadDigest(value:unknown):string {
 const hash=createHash('sha256')
 let chunks:string[]=[],size=0
 const emit=(chunk:string)=>{
  chunks.push(chunk);size+=chunk.length
  if(size>=32768){hash.update(chunks.join(''));chunks=[];size=0}
 }
 const visit=(item:unknown,context:'root'|'object'|'array')=>{
  if(Array.isArray(item)){
   emit('[')
   for(let i=0;i<item.length;i++){if(i)emit(',');visit(item[i],'array')}
   emit(']')
  }else if(item&&typeof item==='object'){
   emit('{')
   const keys=Object.keys(item).sort()
   for(let i=0;i<keys.length;i++){if(i)emit(',');const key=keys[i];emit(JSON.stringify(key)+':');visit((item as Record<string,unknown>)[key],'object')}
   emit('}')
  }else{
   const encoded=JSON.stringify(item)
   // Preserve the historical encoding for undefined/non-JSON properties too:
   // interpolation emits "undefined" in objects and Array.join emits an empty slot.
   if(encoded!==undefined)emit(encoded)
   else if(context==='object')emit('undefined')
   else if(context==='root')throw new TypeError('timestamp_payload_required')
  }
 }
 visit(value,'root')
 if(chunks.length)hash.update(chunks.join(''))
 return hash.digest('hex')
}
