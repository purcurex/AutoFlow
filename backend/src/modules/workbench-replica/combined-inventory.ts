type Row=Record<string,any>
const warehouse=(r:Row)=>{
 const value=String(r.warehouseCode||r.warehouse||'').trim().toLowerCase()
 if(['01','hz','hangzhou','杭州','杭州仓'].includes(value))return 'HZ'
 if(['hndglb','sz','shenzhen','深圳','深圳仓'].includes(value))return 'SZ'
 return value
}
/** Names can bridge the current API's missing customer ID only when the match is unique. */
export function mergeInventory(reserved:Row[],current:Row[]):Row[]{
 const matches=(s:Row,c:Row)=>s.sku===c.sku&&!!warehouse(s)&&warehouse(s)===warehouse(c)&&c.pool!=='public'&&c.pool!=='unknown'&&!!c.customer&&
  (c.customer.id?s.customerId===c.customer.id:!!s.customerName&&s.customerName===c.customer.name)
 const consumed=new Set<number>()
 const result:Row[]=reserved.map(s=>{
  const candidates=current.map((c,i)=>({c,i})).filter(({c})=>matches(s,c))
  const match=candidates.length===1&&reserved.filter(r=>matches(r,candidates[0].c)).length===1?candidates[0]:undefined
  if(match)consumed.add(match.i)
  return {...s,reservedRecord:true,pool:'customer',instantQuantity:match?.c.onHand??null,baseUnit:match?.c.baseUnit??null}
 })
 current.forEach((c,i)=>{if(!consumed.has(i))result.push({...c,reservedRecord:false,id:'current:'+c.id,customerId:c.customer?.id??null,customerName:c.customer?.name??'',customerCode:'',fullPayment:{available:null,locked:null,onHand:null},deposit:{available:null,locked:null,onHand:null},instantQuantity:c.onHand,baseUnit:c.baseUnit??null})})
 return result
}
