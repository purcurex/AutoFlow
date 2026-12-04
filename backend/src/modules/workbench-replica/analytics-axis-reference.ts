export interface AxisPeriod { id:'current'|'previous'|'halfYear';from:string;to:string;start:string;end:string }
const date=(time:number)=>new Date(time).toISOString().slice(0,10)
/** Same UTC+8 calendar shortcuts as the UI, bounded by proven registration coverage. */
export function analyticsAxisPeriods(now=new Date(),coverage?:{from:string;to:string}):AxisPeriod[] {
 const today=date(+now+8*3600000),end=coverage&&coverage.to<today?coverage.to:today
 const lower=coverage&&coverage.from>'2026-01-01'?coverage.from:'2026-01-01'
 const [y,m]=today.split('-').map(Number)
 const ranges=[
  {id:'current' as const,from:`${today.slice(0,7)}-01`,to:end},
  {id:'previous' as const,from:date(Date.UTC(y,m-2,1)),to:date(Date.UTC(y,m-1,0))},
  {id:'halfYear' as const,from:date(Date.UTC(y,m-6,1)),to:end},
 ]
 return ranges.map(p=>({...p,from:p.from<lower?lower:p.from,to:p.to>end?end:p.to})).filter(p=>p.from<=p.to).map(p=>({...p,
  start:new Date(`${p.from}T00:00:00+08:00`).toISOString(),end:new Date(Date.parse(`${p.to}T00:00:00+08:00`)+86400000).toISOString(),
 }))
}

/** Extra aggregates share the already authorized source CTE and SQL snapshot. No source API calls. */
export function analyticsAxisSql(options:{param:number;dimensions:string[];registration?:boolean;money?:boolean;strictAmount?:boolean}) {
 const {param,dimensions,registration,money,strictAmount}=options
 const count=registration?'registrations':'orders'
 const ctes=`, axis_periods AS (
 SELECT * FROM jsonb_to_recordset($${param}::jsonb) AS p(id text,"start" timestamptz,"end" timestamptz)
 ), axis_grouped AS (
 SELECT p.id period,d.dimension,d.id,d.label,${money?'currency':'NULL::text'} currency,count(*)::numeric count_value,
 ${money?`${strictAmount?'CASE WHEN count(order_amount)=count(*) THEN sum(order_amount) END':'sum(order_amount)'}`:'NULL::numeric'} amount_value,
 ${registration?'NULL::numeric':'CASE WHEN count(quantity)=count(*) THEN sum(quantity) END'} quantity_value
 FROM source CROSS JOIN axis_periods p CROSS JOIN LATERAL (VALUES ${dimensions.join(',')}) d(dimension,id,label)
 WHERE ${registration?'created_at':'paid_at'}>=p.start AND ${registration?'created_at':'paid_at'}<p.end
 ${registration?'':'AND ($7::text[] IS NULL OR warehouse_code=ANY($7)) AND ($8::text IS NULL OR currency=$8)'}
 ${money&&!strictAmount?'AND currency IS NOT NULL AND order_amount IS NOT NULL':''}
 GROUP BY p.id,d.dimension,d.id,d.label${money?',currency':''}
 ), axis_bounds AS (
 SELECT period,dimension,currency,v.metric,min(v.value)::text min,max(v.value)::text max
 FROM axis_grouped CROSS JOIN LATERAL (VALUES ('${count}',count_value),('amount',amount_value),('quantity',quantity_value)) v(metric,value)
 WHERE v.value IS NOT NULL GROUP BY period,dimension,currency,v.metric
 )`
 return {ctes,json:`'axisReference',jsonb_build_object('periods',$${param}::jsonb,'bounds',coalesce((SELECT jsonb_agg(b) FROM axis_bounds b),'[]'::jsonb)),`}
}
