import {ConfigService} from '@nestjs/config'
import {CollectedWorkbenchService} from './collected-workbench.service'
const inventory={id:'i',status:'C',org_id:'100000',org_number:'org',hzkj_customer_id:'c',hzkj_local_sku_id:'s',hzkj_local_sku_number:'SKU',hzkj_warehouse_number:'01',hzkj_total_available_qty:4,hzkj_lock_qty:1,hzkj_deposit_avail_qty:2,hzkj_deposit_lock_qty:0}
function setup(){
 const db={query:jest.fn().mockResolvedValue([{source_id:'c'}])},s=new CollectedWorkbenchService(db as any,{} as any,new ConfigService({FOP_MANUAL_INVENTORY_ENABLED:'true',FOP_KINGDEE_INVENTORY_ORG_NUMBER:'org'}))
 const context={signature:'v1',batch:{id:'b',company_id:'100000'},filter:{employeeIds:['e']},org:{members:[{employeeId:'e',fopUserId:'u'}]}}
 jest.spyOn(s as any,'context').mockResolvedValue(context)
 const read=jest.fn().mockResolvedValue({pageNo:1,pageSize:100,totalCount:1,lastPage:true,rows:[inventory]});(s as any).nativeInventory={queryManualInventory:read}
 return {s,db,read}
}
it('filters customer rights before pagination, retains native warehouse and never invents physical stock',async()=>{
 const {s,read}=setup();const r=await s.inventory('user',{page:1,pageSize:50,warehouseCode:'HZ'},'reserved')
 expect(r.total).toBe(1);expect(r.items[0]).toMatchObject({customerId:'c',onHand:null,fullPayment:{available:4,locked:1}})
 expect(read).toHaveBeenCalledTimes(1)
})
it('rejects foreign explicit customer before upstream call',async()=>{const {s,read}=setup();await expect(s.inventory('user',{customerId:'foreign'},'reserved')).rejects.toThrow();expect(read).not.toHaveBeenCalled()})
it('rechecks revocation before response',async()=>{const {s,db}=setup();db.query.mockResolvedValueOnce([{source_id:'c'}]).mockResolvedValueOnce([]);expect((await s.inventory('user',{page:1,pageSize:50},'reserved')).total).toBe(0)})
it('rejects inaccessible selected orders before inventory call',async()=>{const {s,db,read}=setup();db.query.mockResolvedValueOnce([{source_id:'c'}]).mockResolvedValueOnce([]);await expect(s.inventory('user',{orderIds:['foreign']},'reserved')).rejects.toThrow();expect(read).not.toHaveBeenCalled()})
it('rejects malformed current responses without treating them as empty stock',async()=>{
 const {s,read}=setup();read.mockResolvedValue({rows:[]})
 await expect(s.inventory('user',{mode:'search',search:'SKU'},'current')).rejects.toThrow()
 expect(read).toHaveBeenCalledTimes(1)
})
it('filters selected reserved customer and SKU pairs after complete source pagination',async()=>{
 const {s,db,read}=setup();db.query.mockResolvedValueOnce([{source_id:'c'},{source_id:'c2'}]).mockResolvedValueOnce([{source_id:'stock',display:{customerId:'c2',items:[{sku:'SKU'}]}}]).mockResolvedValue([{source_id:'c'},{source_id:'c2'}])
 read.mockResolvedValue({pageNo:1,pageSize:100,totalCount:2,lastPage:true,rows:[inventory,{...inventory,id:'i2',hzkj_customer_id:'c2'}]})
 const result=await s.inventory('user',{orderIds:['stock'],page:1,pageSize:50},'reserved')
 expect(read).toHaveBeenCalledTimes(1);expect(read.mock.calls[0][1].data).toEqual({});expect(result.items.map(r=>r.customerId)).toEqual(['c2'])
})
it('does not fan out one request per customer or reject users with more than twenty customers',async()=>{
 const {s,db,read}=setup();db.query.mockResolvedValue(Array.from({length:21},(_,i)=>({source_id:i===0?'c':'c'+i})))
 expect((await s.inventory('user',{page:1,pageSize:50},'reserved')).total).toBe(1)
 expect(read).toHaveBeenCalledTimes(1)
})
it('accepts missing organization only through an authorized customer of the configured company; rejects explicit foreign company',async()=>{
 const {s,read}=setup();read.mockResolvedValue({pageNo:1,pageSize:100,totalCount:3,lastPage:true,rows:[{...inventory,org_id:'0',org_number:''},{...inventory,id:'foreign',org_id:'foreign'},{...inventory,id:'unbound',org_id:'0',org_number:'',hzkj_customer_id:'unknown'}]})
 expect((await s.inventory('user',{page:1,pageSize:50},'reserved')).items.map(r=>r.id)).toEqual(['i'])
})
it('deduplicates selected SKU codes and preserves native quantities without material-ID dependencies',async()=>{
 const {s,db,read}=setup();const line={hzkj_local_sku_number:'SKU'}
 db.query.mockResolvedValueOnce([{source_id:'c'}]).mockResolvedValueOnce([{source_id:'order',raw:{hzkj_orders_billentry:[line,line]}}])
 read.mockResolvedValue({items:[{materialCode:'SKU',quantity:'0',warehouse:'杭州仓'}],nextCursor:null})
 const result=await s.inventory('user',{mode:'selected',orderIds:['order'],page:1,pageSize:50},'current')
 expect(read).toHaveBeenCalledTimes(1);expect(result.items[0]).toMatchObject({sku:'SKU',onHand:0,free:null})
})
it('preserves a distinguishable unavailable-endpoint error rather than generic loading failure',async()=>{
 const {s,db,read}=setup();(await (s as any).context()).filter.employeeIds=null
 db.query.mockResolvedValueOnce([{source_id:'c'}]).mockResolvedValueOnce([{source_id:'order',raw:{hzkj_orders_billentry:[{hzkj_material_id:'material',hzkj_material_number:'MAT',hzkj_local_sku_number:'SKU'}]}}])
 read.mockRejectedValue(Object.assign(new Error('endpoint'),{code:'fop_endpoint_not_published'}))
 await expect(s.inventory('user',{mode:'selected',orderIds:['order']},'current')).rejects.toMatchObject({response:{code:'fop_inventory_endpoint_unavailable'}})
})
it('allows an authorized salesperson to query current inventory by SKU without an order material mapping',async()=>{
 const {s,read}=setup();read.mockResolvedValue({items:[{materialCode:'SKU-1',materialName:'Product',warehouse:'HangZhou',customer:'Other customer',quantity:7,baseUnit:'pcs'}],nextCursor:null})
 const r=await s.inventory('user',{mode:'search',search:'SKU',page:1,pageSize:50},'current')
 expect(r.total).toBe(1);expect(r.items[0]).toMatchObject({sku:'SKU-1',customer:{name:'Other customer'},onHand:7})
 expect(read).toHaveBeenCalledWith('current',{query:{keyword:'SKU',pageSize:100}})
})
it('reads reserved inventory once and filters authorized customers locally when the source has no customer filter',async()=>{
 const {s,read}=setup();read.mockResolvedValue({pageNo:1,pageSize:100,totalCount:2,lastPage:true,rows:[inventory,{...inventory,id:'foreign',hzkj_customer_id:'foreign'}]})
 const r=await s.inventory('user',{customerId:'c',page:1,pageSize:50},'reserved')
 expect(r.total).toBe(1);expect(read.mock.calls[0][1].data).toEqual({})
})

it('applies current customer and warehouse filters before local pagination',async()=>{
 const {s,read}=setup();read.mockResolvedValue({items:[{materialCode:'SKU',warehouse:'HangZhou',customer:'Alice',quantity:1},{materialCode:'SKU',warehouse:'ShenZhen',customer:'Alice',quantity:2},{materialCode:'SKU',warehouse:'HangZhou',customer:'Bob',quantity:3}],nextCursor:null})
 const r=await s.inventory('user',{mode:'search',search:'SKU',customerSearch:'alice',warehouseCode:'HZ',page:1,pageSize:50},'current')
 expect(r.total).toBe(1);expect(r.items[0].onHand).toBe(1)
})
it('reads selected fulfillment orders and restricts reserved stock to their customer/SKU pairs',async()=>{
 const {s,db,read}=setup()
 db.query.mockResolvedValueOnce([{source_id:'c'},{source_id:'c2'}]).mockResolvedValueOnce([{source_id:'order',display:{customerId:'c',items:[{sku:'SKU'}]}}]).mockResolvedValue([{source_id:'c'},{source_id:'c2'}])
 read.mockResolvedValue({pageNo:1,pageSize:100,totalCount:3,lastPage:true,rows:[inventory,{...inventory,id:'other-sku',hzkj_local_sku_number:'OTHER'},{...inventory,id:'other-customer',hzkj_customer_id:'c2'}]})
 const result=await s.inventory('user',{orderIds:['order'],orderSource:'fulfillment'},'reserved')
 expect(db.query.mock.calls[1][0]).toContain('FROM hz_fop_collected_orders')
 expect(result.items.map(r=>r.id)).toEqual(['i'])
})

it('queries current inventory for selected stock-order SKUs only',async()=>{
 const {s,db,read}=setup()
 db.query.mockResolvedValueOnce([{source_id:'c'}]).mockResolvedValueOnce([{source_id:'stock',display:{items:[{sku:'SKU'},{sku:'SKU'}]}}])
 read.mockResolvedValue({items:[{materialCode:'SKU',quantity:5,warehouse:'HangZhou'},{materialCode:'SKU-other',quantity:9,warehouse:'HangZhou'}],nextCursor:null})
 const result=await s.inventory('user',{mode:'selected',orderIds:['stock'],orderSource:'stock'},'current')
 expect(db.query.mock.calls[1][0]).toContain("entity_type='stock_orders'")
 expect(read).toHaveBeenCalledTimes(1)
 expect(result.items.map(r=>r.sku)).toEqual(['SKU'])
})
it('combines complete source results once while keeping reserved filters out of current pools',async()=>{
 const {s,db}=setup();db.query.mockResolvedValue([{source_id:'c',name:'Customer'}])
 const call=jest.spyOn(s,'inventory').mockImplementation(async(_u,q,k)=>({items:k==='reserved'?[{id:'r',sku:'SKU',warehouseCode:'01',customerId:'c',customerName:'Customer'}]:[{id:'i',sku:'SKU',warehouse:'HangZhou',customer:{id:null,name:'Customer'},onHand:7}],total:1,owners:[],asOf:'now'} as any))
 const result=await s.combinedInventory('user',{search:'SKU',ownerId:'e',departmentId:'d',workbenchRole:'sales'})
 expect(result.items).toHaveLength(1);expect(result.items[0].instantQuantity).toBe(7)
 expect(call).toHaveBeenCalledTimes(2);expect(call.mock.calls[1][1]).not.toHaveProperty('ownerId');expect(call.mock.calls[1][1]).not.toHaveProperty('departmentId');expect(call.mock.calls.every(c=>c[3]===true)).toBe(true)
})
it('keeps successful reserved results on current failure and does not treat customer-only queries as zero stock',async()=>{
 const {s}=setup();jest.spyOn(s,'inventory').mockResolvedValue({items:[{id:'r',sku:'SKU'}],owners:[]} as any)
 const result=await s.combinedInventory('user',{customerSearch:'customer'})
 expect(result.items).toHaveLength(1);expect(result.errors.current).toBe('inventory_sku_required');expect(result.items[0].instantQuantity).toBeNull()
})
it('rejects an empty query without touching either source and fails closed on revoked access',async()=>{
 const {s}=setup();const call=jest.spyOn(s,'inventory')
 await expect(s.combinedInventory('user',{})).rejects.toThrow();expect(call).not.toHaveBeenCalled()
 call.mockRejectedValue(Object.assign(new Error('denied'),{getStatus:()=>403}))
 await expect(s.combinedInventory('user',{search:'SKU'})).rejects.toThrow('denied')
})

it('fills the same customer code on reserved and current-only SKU rows without guessing same-name customers',async()=>{
 const {s,db}=setup();db.query.mockResolvedValue([{source_id:'c',name:'Customer',code:'HZ00446'},{source_id:'x',name:'Duplicate',code:'HX'},{source_id:'y',name:'Duplicate',code:'HY'}])
 jest.spyOn(s,'inventory').mockImplementation(async(_u,_q,k)=>({items:k==='reserved'?[{id:'r',sku:'A',customerId:'c',customerName:'Customer',warehouseCode:'01'}]:[{id:'i',sku:'B',warehouse:'杭州仓',pool:'customer',customer:{id:null,name:'Customer'},onHand:7},{id:'j',sku:'C',warehouse:'杭州仓',pool:'customer',customer:{id:null,name:'Duplicate'},onHand:1}],owners:[]} as any))
 const result=await s.combinedInventory('user',{search:'SKU'})
 expect(result.items.filter(r=>r.customerName==='Customer').map(r=>r.customerCode)).toEqual(['HZ00446','HZ00446'])
 expect(result.items.find(r=>r.sku==='B')).toMatchObject({reservedRecord:false,instantQuantity:7})
 expect(result.items.find(r=>r.sku==='C')?.customerCode).toBe('')
})
it('shares only in-flight source reads and fetches again after completion',async()=>{
 const {s,read}=setup();let finish!:(value:any)=>void
 read.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 const first=s.inventory('user',{search:'SKU'},'reserved'),second=s.inventory('user',{search:'SKU'},'reserved')
 await new Promise(resolve=>setImmediate(resolve));expect(read).toHaveBeenCalledTimes(1)
 finish({pageNo:1,pageSize:100,totalCount:1,lastPage:true,rows:[inventory]})
 expect((await Promise.all([first,second])).map(r=>r.total)).toEqual([1,1])
 await s.inventory('user',{search:'SKU'},'reserved');expect(read).toHaveBeenCalledTimes(2)
})
