import { BUSINESS_START_DATE } from './business-years'

export type AnalyticsDateShortcut='current'|'previous'|'last6months'|'currentWeek'|'previousWeek'|'last4weeks'
interface Limits {min?:string;max?:string}
const iso=(time:number)=>new Date(time).toISOString().slice(0,10)

/** UTC+8 date labels. Keep last month through the first complete Monday–Sunday week. */
export function defaultAnalyticsMonth(today:string):'current'|'previous' {
 const first=new Date(`${today.slice(0,7)}-01T00:00:00Z`)
 const firstMonday=1+(8-first.getUTCDay())%7
 return Number(today.slice(-2))<=firstMonday+6?'previous':'current'
}

/** Coverage clips a calendar period; it must never redefine which month "previous" means. */
export function analyticsDateRange(today:string,shortcut:AnalyticsDateShortcut,limits:Limits={}) {
 const [year,month]=today.split('-').map(Number)
 let start=iso(Date.UTC(year!,month!-1-(shortcut==='previous'?1:shortcut==='last6months'?5:0),1))
 let end=shortcut==='previous'?iso(Date.UTC(year!,month!-1,0)):today
 if(shortcut==='currentWeek'||shortcut==='previousWeek'||shortcut==='last4weeks'){
  const date=new Date(`${today}T00:00:00Z`)
  const saturday=date.getTime()-((date.getUTCDay()+1)%7)*86400_000
  start=iso(saturday-(shortcut==='previousWeek'?7:shortcut==='last4weeks'?21:0)*86400_000)
  end=shortcut==='previousWeek'?iso(saturday-86400_000):today
 }
 const min=limits.min??BUSINESS_START_DATE,max=limits.max&&limits.max<today?limits.max:today
 return {from:start<min?min:start,to:end>max?max:end}
}

export function initialAnalyticsRange(today:string,limits:Limits={}) {
 const preferred=defaultAnalyticsMonth(today)
 for(const shortcut of [...new Set([preferred,'current'] as const)]) {
  const range=analyticsDateRange(today,shortcut,limits)
  if(range.from<=range.to)return {...range,shortcut:shortcut as AnalyticsDateShortcut|''}
 }
 // Old registration captures stay queryable without mislabelling them as this/last month.
 const end=limits.max&&limits.max<today?limits.max:today,min=limits.min??BUSINESS_START_DATE
 return {from:[`${end.slice(0,7)}-01`,min].sort().at(-1)!,to:end,shortcut:'' as AnalyticsDateShortcut|''}
}

/** Trend shortcuts retain the selected period as the ending period. */
export function analyticsTrendRange(today:string,shortcut:AnalyticsDateShortcut,limits:Limits={}){
 const anchor=shortcut==='previous'||shortcut==='previousWeek'?analyticsDateRange(today,shortcut,{min:'0001-01-01'}).to:today
 return analyticsDateRange(anchor,['currentWeek','previousWeek','last4weeks'].includes(shortcut)?'last4weeks':'last6months',limits)
}
