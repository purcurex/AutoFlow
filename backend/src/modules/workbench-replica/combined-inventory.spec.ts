import { mergeInventory } from './combined-inventory'
const reserved=(id='c1')=>({id:'r'+id,customerId:id,customerName:'Customer',sku:'SKU',warehouseCode:'01',warehouse:'HangZhou',fullPayment:{available:2,locked:1},deposit:{available:3,locked:0}})
const current=(customer:any={id:null,name:'Customer'})=>({id:'i',sku:'SKU',warehouse:'杭州仓',warehouseCode:null,customer,pool:customer?'customer':'public',onHand:10,baseUnit:'pcs'})
it('joins unique customers and warehouses but keeps public and current-only inventory separate',()=>{
 const rows=mergeInventory([reserved()],[current(),current(null),{...current(),sku:'OTHER'}])
 expect(rows).toHaveLength(3);expect(rows[0]).toMatchObject({instantQuantity:10,fullPayment:{available:2}})
 expect(rows.find(r=>r.pool==='public')).toMatchObject({instantQuantity:10,fullPayment:{available:null}})
})
it('never matches ambiguous customer names or unknown pools and does not sum duplicate balances',()=>{
 expect(mergeInventory([reserved('c1'),reserved('c2')],[current()])).toHaveLength(3)
 const rows=mergeInventory([reserved()],[current(),{...current(),id:'i2'}]);expect(rows.filter(r=>r.instantQuantity===10)).toHaveLength(2)
 expect(rows.find(r=>r.id==='rc1')?.instantQuantity).toBeNull()
})

it('joins verified Shenzhen warehouse codes and does not join missing warehouses',()=>{
 expect(mergeInventory([{...reserved(),warehouseCode:'HNDGLB'}],[{...current(),warehouse:'深圳仓'}])[0].instantQuantity).toBe(10)
 expect(mergeInventory([{...reserved(),warehouseCode:'',warehouse:''}],[{...current(),warehouse:''}])).toHaveLength(2)
})
