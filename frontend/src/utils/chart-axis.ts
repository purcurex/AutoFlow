export interface AxisPeriod {id:'current'|'previous'|'halfYear';from:string;to:string}
export interface AxisBound {period:AxisPeriod['id'];dimension:string;metric:string;currency:string|null;min:number|string;max:number|string}
export interface AxisReference {periods:AxisPeriod[];bounds:AxisBound[]}

/** Always include zero and leave one readable tick of headroom at an exact peak. */
export function niceAxis(values:unknown[],integer=false) {
 const numbers=values.filter(v=>v!==null&&v!==undefined&&v!=='').map(Number).filter(Number.isFinite)
 const low=Math.min(0,...numbers),high=Math.max(0,...numbers)
 if(low===0&&high===0)return {min:0,max:5,interval:1}
 const target=(high-low)/5,power=10**Math.floor(Math.log10(target))
 const interval=Math.max(integer?1:0,[1,2,5,10].map(n=>n*power).find(n=>n>=target)!)
 const clean=(n:number)=>Number(n.toPrecision(12))
 return {min:low<0?clean((Math.ceil(low/interval)-1)*interval):0,max:high>0?clean((Math.floor(high/interval)+1)*interval):0,interval:clean(interval)}
}

/** The two months share a scale; six months has its own, independent of click order. */
export function comparisonAxis(reference:AxisReference|undefined,range:{from:string;to:string}|undefined,dimension:string,metric:string,currency?:string) {
 if(!reference||!range||!reference.periods.some(p=>p.from===range.from&&p.to===range.to))return undefined
 const department=reference.bounds.some(b=>b.dimension==='person_department')?'person_department':'department'
 const rows=reference.bounds.filter(b=>(b.dimension===dimension||dimension==='person'&&b.dimension===department)&&b.metric===metric&&(!currency||b.currency===currency))
 if(!rows.length)return undefined
 const values=(periods:string[])=>rows.filter(b=>periods.includes(b.period)).flatMap(b=>[Number(b.min),Number(b.max)]).filter(Number.isFinite)
 const months=values(['current','previous']),half=values(['halfYear'])
 const halfPeriod=reference.periods.find(p=>p.id==='halfYear')
 const isHalf=halfPeriod?.from===range.from&&halfPeriod.to===range.to
 return niceAxis(isHalf?half:months,['orders','registrations'].includes(metric))
}

/** Multiple authorized registration departments retain their existing shared scale. */
export function mergeAxisReferences(refs:(AxisReference|undefined)[]):AxisReference|undefined {
 const first=refs.find(Boolean)
 return first?{periods:first.periods,bounds:refs.flatMap(r=>r?.bounds??[])}:undefined
}
