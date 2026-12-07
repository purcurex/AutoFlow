/** Shared employee identity colors, independent of the application palette. */
export const EMPLOYEE_COLORS=['#00b894','#8b6ce0','#ef6c35','#df4f9b','#16a6c9','#b58a16']
export const EMPLOYEE_DARK_COLORS=['#39d9b2','#b49aff','#ff9566','#ff84c0','#58cfe9','#e4bf53']
export const employeeColor=(index:number)=>EMPLOYEE_COLORS[((index%6)+6)%6]!
export function themedEmployeeColor(color:string,dark:boolean){
 const index=EMPLOYEE_COLORS.indexOf(color.toLowerCase())
 return index<0?color:dark?EMPLOYEE_DARK_COLORS[index]!:EMPLOYEE_COLORS[index]!
}
