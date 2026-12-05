const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=__dirname,html=fs.readFileSync(path.join(root,'HyperZone移动端交互原型.html'),'utf8'),scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const element={value:'',innerHTML:'',scrollTop:0,style:{},classList:{add(){},remove(){}}};
const context=vm.createContext({console,Intl,Date,Set,JSON,URL,Blob,localStorage:{getItem(){return null},setItem(){}},location:{hash:'#home'},document:{querySelector(){return element},addEventListener(){}},window:{addEventListener(){}},setTimeout,clearTimeout});
vm.runInContext(scripts.join('\n'),context);
const report=vm.runInContext(`(()=>{
 const problems=[];let renderCount=0,fields=0;
 for(const q of SCHEMA){const cards=queue(q),details=detail(q,0);renderCount+=2;if(!cards.includes('order-card'))problems.push(q.id+' missing cards');for(const f of q.fields){fields++;if(!details.includes('<dt>'+f+'</dt>'))problems.push(q.id+' missing '+f)}}
 state.chart='freight';let sums=[];for(const dimension of ['物流服务商','物流渠道','仓库','业务员','业务部门','客户']){state.dimension=dimension;const d=chartData();sums.push(Math.round(d.reduce((s,x)=>s+x.cur,0)*100));for(const period of ['day','week','month','year']){state.period=period;for(const x of d){const buckets=chartBuckets(x);if(Math.round(buckets.reduce((s,b)=>s+b.cur,0)*100)!==Math.round(x.cur*100))problems.push('chart sum mismatch')}}}
 if(new Set(sums).size!==1)problems.push('dimension totals differ');
 const q=qById('sales-review');state.filters[q.id]={warehouse:'HangZhou'};if(currentRows(q).some(r=>r.warehouse!=='HangZhou'))problems.push('warehouse filter');
 state.filters[q.id]={search:'impossible-search'};if(currentRows(q).length)problems.push('search filter');state.filters[q.id]={};
 for(const c of charts){state.chart=c[0];state.dimension='业务部门';chartScreen(c[0]);chartTable(c[0]);renderCount+=2}
 const calls=[home,workbench,analytics,customersHome,()=>crmList('leads'),()=>crmList('opportunities'),()=>crmDetail('lead',0),()=>crmDetail('opp',0),()=>crmForm('lead'),()=>crmForm('opp'),followups,receipts,progress,inventory,me,syncPage,login,settings,spec];for(const fn of calls){fn();renderCount++}
 return {problems,renderCount,fields,pages:pages.length,lists:SCHEMA.length,countries:COUNTRY_CODES.length,chartDimensionTotals:sums};})()`,context);
assert.deepEqual(Array.from(report.problems),[]);assert.equal(report.lists,23);assert.equal(report.fields,290);assert.equal(report.countries,249);assert(!/\b(?:fetch|XMLHttpRequest)\s*\(/.test(scripts.join('\n')));assert(!/<(?:script|link)[^>]+(?:src|href)=["']https?:/.test(html));assert(!/__SCHEMA__|__LOGO__|__SCRIPT__/.test(html));
fs.writeFileSync(path.join(root,'validation.json'),JSON.stringify({...report,standalone:true,sourceApiCalls:0},null,2));console.log(JSON.stringify(report));
