import {selectedInventoryPages} from './native-inventory'
it('runs at most three SKUs concurrently and preserves SKU order',async()=>{
 let active=0,peak=0
 const read=jest.fn(async(_kind,body)=>{
  active++;peak=Math.max(peak,active)
  await new Promise(resolve=>setImmediate(resolve));active--
  return {items:[{materialCode:body.query.keyword,warehouse:'HZ',quantity:1}],nextCursor:null}
 })
 const rows=await selectedInventoryPages(read,['A','B','C','D','E','F'])
 expect(peak).toBe(3);expect(rows.map(r=>r.sku)).toEqual(['A','B','C','D','E','F']);expect(read).toHaveBeenCalledTimes(6)
})
it('rejects partial results and stops scheduling additional SKUs after failure',async()=>{
 const read=jest.fn(async()=>{throw Error('upstream failed')})
 await expect(selectedInventoryPages(read,['A','B','C','D','E'])).rejects.toThrow('upstream failed')
 expect(read).toHaveBeenCalledTimes(3)
})
