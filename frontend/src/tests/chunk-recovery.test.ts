import {it,expect,vi} from 'vitest'
import {recoverStaleChunk} from '@/utils/chunk-recovery'
it('reloads a stale route chunk once and prevents a reload loop',()=>{
 const values=new Map<string,string>(),storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v)}}
 const reload=vi.fn(),error=new Error('Failed to fetch dynamically imported module: https://example.com/assets/old.js')
 expect(recoverStaleChunk(error,storage,reload,100000)).toBe(true)
 expect(recoverStaleChunk(error,storage,reload,100100)).toBe(false)
 expect(reload).toHaveBeenCalledTimes(1)
 expect(recoverStaleChunk(new Error('Invalid credentials'),storage,reload,200000)).toBe(false)
})
it('does not reload when a durable loop guard cannot be written',()=>{
 const reload=vi.fn()
 expect(recoverStaleChunk(new Error('Importing a module script failed'),{getItem:()=>null,setItem:()=>{throw Error('blocked')}},reload)).toBe(false)
 expect(reload).not.toHaveBeenCalled()
})
