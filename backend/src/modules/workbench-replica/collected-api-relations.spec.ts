import {normalizeApiRelations} from './collected-api-relations'
const root={id:'1',number:'TO1',kind:'fulfillment'},at='2026-11-25T00:00:00Z'
const bill=(entity:string,billId:string,billNo:string)=>({entity,billId,billNo,billStatus:'C'})
const link=(sourceEntity:string,sourceBillId:string,targetEntity:string,targetBillId:string)=>({sourceEntity,sourceBillId,targetEntity,targetBillId,basis:'BOTP'})
const fixture=()=>({orderId:'1',orderNo:'TO1',level:'BILL',complete:true,bills:[bill('hzkj_orders','1','TO1'),bill('hzkj_orders','2','TO2'),bill('hzkj_purapplybill','3','PA3'),bill('hzkj_purorderbill','4','PO4')],links:[link('hzkj_orders','1','hzkj_purapplybill','3'),link('hzkj_purapplybill','3','hzkj_purorderbill','4'),link('hzkj_orders','2','hzkj_purorderbill','4')]})
it('uses actual application-to-purchase edge while excluding sibling orders',()=>{const g=normalizeApiRelations(fixture(),root,at);expect(g.documents.map(d=>d.number)).toEqual(['TO1','PA3','PO4']);expect(g.relations).toHaveLength(2);expect(g.quantityComplete).toBe(false)})
it('rejects mismatched roots and dangling edges',()=>{expect(()=>normalizeApiRelations(fixture(),{...root,id:'2'},at)).toThrow();const f=fixture();f.bills.pop();expect(()=>normalizeApiRelations(f,root,at)).toThrow()})
it('keeps the source incompleteness without treating bill edges as quantity allocation',()=>{const f={...fixture(),complete:false,issues:[{code:'USAGE_RECORD_INVALID'}]};expect(normalizeApiRelations(f,root,at)).toMatchObject({complete:false,quantityComplete:false,issues:f.issues})})

it('accepts standard inventory documents in the business chain',()=>{const f=fixture();f.bills.push(bill('im_purinbill','5','IN5'));f.links.push(link('hzkj_purorderbill','4','im_purinbill','5'));expect(normalizeApiRelations(f,root,at).documents).toHaveLength(4)})
it('rejects a node identity that contradicts the requested root number',()=>{const f=fixture();f.bills[0].billNo='TO99';expect(()=>normalizeApiRelations(f,root,at)).toThrow('relation_root_number_mismatch')})
import {readApiRelations} from './collected-api-relations'
it('does not serve complete but invalidated API snapshots',async()=>{
 const raw=fixture(),now=new Date().toISOString();const db={query:jest.fn().mockResolvedValueOnce([{raw,captured_at:now}]).mockResolvedValueOnce([{requested_version:'2',published_version:'1',checked_at:now}])}
 expect(await readApiRelations(db,'b',{source_id:'1',number:'TO1',kind:'fulfillment'})).toBeNull()
})
it('accepts unified production root identity but rejects inconsistent legacy or entity identity',()=>{
 const {orderId,orderNo,...f}=fixture()
 const current={...f,billId:orderId,billNo:orderNo,billType:'platformOrder',entity:'hzkj_orders'}
 expect(normalizeApiRelations(current,root,at).relations).toHaveLength(2)
 expect(()=>normalizeApiRelations({...current,orderId:'99'},root,at)).toThrow()
 expect(()=>normalizeApiRelations({...current,entity:'hzkj_stock_order_new'},root,at)).toThrow()
})

it('rejects numeric link IDs before concatenation, even when the string would match',()=>{
 const f=fixture()
 expect(()=>normalizeApiRelations({...f,links:[{...f.links[0],sourceBillId:1}]},root,at)).toThrow('relation_endpoint_invalid')
})
it('accepts complete stock roots without downstream documents',()=>{
 const raw={billId:'10',billNo:'S1',billType:'stock',entity:'hzkj_stock_order_new',level:'BILL',complete:true,bills:[bill('hzkj_stock_order_new','10','S1')],links:[]}
 expect(normalizeApiRelations(raw,{kind:'stock',number:'S1',id:'10'},at)).toMatchObject({complete:true,relations:[],quantityComplete:false})
})
it('keeps verified links between sweeps only while the published root and queue agree',async()=>{
 const old=new Date(Date.now()-10*86400000).toISOString()
 const raw={...fixture(),billNo:'TO1',billId:'1'}
 const task={requested_version:'3',published_version:'3',checked_at:old,root_number:'TO1'}
 const read=(changes={},version:string|undefined='3')=>readApiRelations({
  query:jest.fn().mockResolvedValueOnce([{raw,display:{relationVersion:version},captured_at:old}])
   .mockResolvedValueOnce([{...task,...changes}]).mockResolvedValueOnce([])
 },'b',{source_id:'1',number:'TO1',kind:'fulfillment'})
 expect((await read())?.relations).toHaveLength(2)
 expect(await read({requested_version:'4'})).toBeNull()
 expect(await read({last_error:'relation_response_incomplete'})).toBeNull()
 expect(await read({root_number:'TO9'})).toBeNull()
 expect(await read({},'2')).toBeNull()
 expect(await read({checked_at:new Date().toISOString()})).toBeNull()
})

function entryFixture(){
 const f=fixture()
 const entries=f.bills.map(({entity,billId},i)=>({entity,billId,entryId:String(10+i),entryKey:'lines',skuNumber:'SKU'+i,unitId:'5',unitName:'PCS',quantity:'999'}))
 const key=(i:number)=>[entries[i].entity,entries[i].billId,'lines',entries[i].entryId].join('/')
 const entryLinks=[[0,2],[2,3],[1,3]].map(([from,to])=>({source:entries[from],target:entries[to]}))
 const allocations=entries.map((e,i)=>({...e,status:'DETERMINED',direction:'FORWARD',
  sourceEntries:[key(i===1?1:0)],attributedQuantity:i===0?'0.00000':'1.23456789012345678900'}))
 return {...f,level:'ENTRY',entries,entryLinks,allocations,quantityStatus:'DETERMINED',quantityComplete:true}
}
it('traces root entry attribution through multiple documents without revealing another order or row totals',()=>{
 const f=entryFixture()
 const graph=normalizeApiRelations(f,root,at)
 expect(graph.documents[0].entries[0].quantity).toBe('0')
 expect(graph.documents[2].entries[0]).toMatchObject({quantity:'1.234567890123456789',sku:'SKU3'})
 expect(JSON.stringify(graph)).not.toMatch(/SKU1|TO2|999/)
 expect(graph.quantityComplete).toBe(false)
})
it('keeps document completeness separate from missing or ambiguous entry evidence',()=>{
 const f=entryFixture()
 f.entries.splice(1,1)
 f.allocations.splice(1,1)
 f.entryLinks.pop()
 expect(normalizeApiRelations(f,root,at).quantityComplete).toBe(true)
 f.allocations[2].unitId='6'
 const graph=normalizeApiRelations(f,root,at)
 expect(graph).toMatchObject({complete:true,quantityComplete:false})
 expect(graph.documents[2].entries[0].quantity).toBeNull()
 f.entryLinks.pop()
 expect(normalizeApiRelations(f,root,at).documents[2].entries).toBeUndefined()
})
it('rejects ambiguous quantities and cross-root claims without dropping valid document links',()=>{
 const f=entryFixture()
 f.allocations[3].sourceEntries=f.allocations[1].sourceEntries
 expect(normalizeApiRelations(f,root,at).documents[2].entries).toBeUndefined()
 f.allocations.push(f.allocations[0])
 const graph=normalizeApiRelations(f,root,at)
 expect(graph.documents.every(doc=>!doc.entries)).toBe(true)
 expect(graph.relations).toHaveLength(2)
})
it('ignores corrupt legacy snapshots so the local chain stays available',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce([{raw:{...fixture(),links:[null]},captured_at:at}])
  .mockResolvedValueOnce([{requested_version:'1',published_version:'1',checked_at:at,root_number:'TO1'}])}
 expect(await readApiRelations(db,'b',{source_id:'1',number:'TO1',kind:'fulfillment'})).toBeNull()
})
