import { localSupplierSource } from './local-supplier-source'
import { NativeSupplierContacts } from '../fop-data/native-supplier-contact'
const batch={id:'batch',company_id:'100000'}
it.each(['purchase','inbound','receipt'] as const)('reads %s only in the authorized batch with exact identity',async kind=>{
 const db={query:jest.fn().mockResolvedValue([{raw:{id:'1',billno:'DOC1',org_id:'100000'}}])}
 const result=await localSupplierSource(db,batch).document(kind,{id:'1',number:'DOC1'})
 expect(result.billno).toBe('DOC1')
 expect(db.query.mock.calls[0][1]).toEqual(['batch',kind==='receipt'?'receipt_notice':kind,'1','DOC1'])
 expect(db.query.mock.calls[0][0]).toContain('LIMIT 2')
})
it.each([{rows:[]},{rows:[{raw:{id:'1'}},{raw:{id:'2'}}]}])('rejects missing or ambiguous local source records',async({rows})=>{
 await expect(localSupplierSource({query:async()=>rows},batch).document('purchase',{number:'CG1'})).rejects.toMatchObject({response:{code:'supplier_source_not_synced'}})
})
it('rejects a conflicting company even when a record was put in the current batch',async()=>{
 await expect(localSupplierSource({query:async()=>[{raw:{id:'1',org_id:'200000'}}]},batch).document('purchase',{id:'1'})).rejects.toThrow('公司')
})
it('follows the exact return entry through local inbound, receipt notice and purchase',async()=>{
 const rows:any={inbound:{id:'in1',billno:'IN1',billentry:[{id:'e1',hzkj_salbillnumber:'TO1',srcbillnumber:'RN1'},{id:'e2',hzkj_salbillnumber:'OTHER',srcbillnumber:'RN2'}]},receipt_notice:{id:'r1',billno:'RN1',hzkj_purchase_order_numbe:'CG1',hzkj_1688_order_n:'1234567890123456789'},purchase:{id:'p1',billno:'CG1',hzkj_sellers_ww:'Seller',hzkj_1688_order_n:'1234567890123456789',hzkj_billentry:[{hzkj_salbillnumber:'TO1'}]}}
 const reader=new NativeSupplierContacts(localSupplierSource({query:async(_sql,p)=>[{raw:rows[p![1]]}]},batch),'100000','')
 const contacts=await reader.returned({lines:[{orderNumber:'TO1',sourceDocumentId:'in1',sourceDocumentNumber:'IN1',sourceEntryId:'e1'}]},'TO1')
 expect(contacts).toHaveLength(1);expect(contacts[0].supplier.wangwangAccount).toBe('Seller')
 await expect(reader.returned({lines:[{orderNumber:'TO1',sourceDocumentId:'in1',sourceDocumentNumber:'IN1',sourceEntryId:'e2'}]},'TO1')).rejects.toThrow('entry mismatch')
})
