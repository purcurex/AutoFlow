/** Presentation only: retain Vue-owned nodes, handlers, native values and order. */
export function labelMobileTables(root:HTMLElement){
 for(const table of root.querySelectorAll<HTMLTableElement>('table')){
  if(table.parentElement?.closest('table') || table.closest('[data-mobile-table="scroll"]')) continue
  const analytics=!!table.closest('.local-analytics,.ov-card,.freight-analysis,.ov-modal,.freight-dialog,.analytics-trend-dialog,.customer-contribution-dialog')
  const headers=Array.from(table.tHead?.rows[0]?.cells??[])
  if(!headers.length)continue
  table.classList.add('mobile-card-table')
  for(const body of Array.from(table.tBodies))for(const row of Array.from(body.rows)){
   let column=0
   for(const cell of Array.from(row.cells)){
    const label=cell.dataset.label||headers[column]?.textContent?.trim()||''
    if(cell.dataset.mobileLabel!==label)cell.dataset.mobileLabel=label
    cell.classList.toggle('mobile-wide-cell',cell.colSpan>1||/商品|Product|异常原因|备注|跟进|计划|反馈/.test(label))
    cell.classList.toggle('mobile-secondary-cell', !analytics && column > 0 && cell.colSpan===1 && !/商品|Product|Shopify|订单金额|Order amount|物流|Logistics|跟踪|Tracking|仓库|Warehouse|状态|Status|入库进度|客户|Customer|名称|Name|国家|Country|阶段|Stage|主题|Subject|编号|Number|单号|操作|Action/.test(label))
    column+=cell.colSpan
   }
   if(row.cells.length>1 && row.querySelector('.mobile-secondary-cell') && !row.querySelector('[data-mobile-details]')){
    const button=document.createElement('button');button.type='button';button.dataset.mobileDetails='';button.className='mobile-row-details'
    button.textContent='详情';button.setAttribute('aria-expanded','false');button.setAttribute('aria-label',`${row.cells[0]?.textContent?.trim().slice(0,60)||'记录'} 详情`)
    button.addEventListener('click',()=>{const open=row.classList.toggle('mobile-details-open');button.setAttribute('aria-expanded',String(open));button.textContent=open?'收起':'详情'})
    row.cells[0]?.append(button)
   }
  }
 }
}
export function observeMobileTables(root:HTMLElement){
 let frame=0
 const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>labelMobileTables(root))}
 const observer=new MutationObserver(update)
 observer.observe(root,{childList:true,subtree:true,characterData:true})
 labelMobileTables(root)
 return()=>{observer.disconnect();cancelAnimationFrame(frame)}
}
