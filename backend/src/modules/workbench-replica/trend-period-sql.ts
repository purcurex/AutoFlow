/** Business weeks run Saturday–Friday in UTC+8; filtering stays within the requested dates. */
export function trendPeriodSql(column:'paid_at'|'created_at',grain:'day'|'week'|'month'){
 const local=`${column} AT TIME ZONE 'Asia/Shanghai'`
 const date=grain==='week'?`(date_trunc('week', (${local}) + interval '2 days') - interval '2 days')`:local
 return `to_char(${date},'${grain==='month'?'YYYY-MM':'YYYY-MM-DD'}')`
}
