/** Stable department identity colors, shared with department performance statistics. */
export const DEPARTMENT_CHART_COLORS = {
  '营销中心': '#287bb5',
  '业务一部': '#00b894',
  '业务二部': '#8b6ce0',
  '业务三部': '#ef6c35',
  '业务四部': '#df4f9b',
} as const

const aliases: Record<string, keyof typeof DEPARTMENT_CHART_COLORS> = {
  'Marketing Center': '营销中心',
  'Sales & Marketing': '营销中心',
  'Sales Department 1': '业务一部',
  'Sales Department 2': '业务二部',
  'Sales Department 3': '业务三部',
  'Sales Department 4': '业务四部',
}

/** Unknown departments stay neutral; filtering or ranking must never assign another department's hue. */
export function departmentChartColor(name: string): string {
  const key = aliases[name.trim()] ?? name.trim()
  return DEPARTMENT_CHART_COLORS[key as keyof typeof DEPARTMENT_CHART_COLORS] ?? '#8793a7'
}

/** Preserve the existing dark department hues independently of the employee palette. */
const DEPARTMENT_DARK_COLORS:Record<string,string>={
 '#00b894':'#39d9b2','#8b6ce0':'#b49aff','#ef6c35':'#ff9566','#df4f9b':'#ff84c0',
}
export function themedDepartmentColor(color:string,dark:boolean){
 return dark?(DEPARTMENT_DARK_COLORS[color.toLowerCase()]??color):color
}
