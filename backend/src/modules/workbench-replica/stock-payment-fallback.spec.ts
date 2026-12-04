import { stockPaymentFallback } from './stock-payment-fallback'
const stock={id:'1',billno:'IO1',hzkj_orderstatus:'2'}
const receipt={id:'2',billno:'SK1',org_id:'100000',billstatus:'C',hzkj_receive_status:'B',hzkj_src_type:'C',hzkj_src_bill:'IO1',hzkj_receive_time:'2026-11-09 21:39:02'}
it('uses confirmed linked receipt and preserves native time',()=>{
 expect(stockPaymentFallback(stock,[receipt],'100000').date.value).toBe('2026-11-09T13:39:02.000Z')
 expect(stockPaymentFallback({...stock,hzkj_receipt_date:'2026-11-10 12:00:00'},[receipt],'100000').evidence).toBeNull()
})
it.each([{hzkj_receive_status:'A'},{billstatus:'A'},{hzkj_void_status:'1'},{org_id:'200000'},{hzkj_src_bill:'IO2'},{hzkj_src_type:'A'},{hzkj_receive_time:''}])('rejects invalid receipt %s',patch=>expect(stockPaymentFallback(stock,[{...receipt,...patch}],'100000').date).toBeNull())
it('supports explicit entry relationship and rejects ambiguous timestamps',()=>{
 expect(stockPaymentFallback(stock,[{...receipt,hzkj_src_bill:'',entryentity:[{hzkj_entry_src_type:'C',hzkj_src_order:'IO1'}]}],'100000').evidence).not.toBeNull()
 expect(stockPaymentFallback(stock,[receipt,{...receipt,id:'3',hzkj_receive_time:'2026-11-10 21:39:02'}],'100000').date).toBeNull()
 expect(stockPaymentFallback(stock,[],'100000').date).toBeNull()
})

it('keeps fulfillment and stock receipt references separate',()=>{
 const order={id:'1',billno:'TO1'}
 const r={...receipt,hzkj_src_type:'A',hzkj_src_bill:'TO1'}
 expect(stockPaymentFallback(order,[r],'100000','fulfillment').date.value).toBe('2026-11-09T13:39:02.000Z')
 expect(stockPaymentFallback(order,[{...r,hzkj_src_type:'C'}],'100000','fulfillment').date).toBeNull()
 expect(stockPaymentFallback(order,[{...r,hzkj_receive_status:'A'}],'100000','fulfillment').date).toBeNull()
})
