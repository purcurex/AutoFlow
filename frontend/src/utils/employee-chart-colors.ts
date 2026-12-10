/** Employee hues are reserved separately from department totals in both modes. */
export const EMPLOYEE_COLORS=['#1f4e79','#b38b24','#00838f','#9c4250','#5b6573','#654b31']
export const EMPLOYEE_DARK_COLORS=['#7fadd6','#dec174','#66c2cc','#de98a2','#a8b5c6','#c4aa87']
export const employeeColor=(index:number)=>EMPLOYEE_COLORS[((index%EMPLOYEE_COLORS.length)+EMPLOYEE_COLORS.length)%EMPLOYEE_COLORS.length]!
/** Missing roster indices use stable identity, never the current ranking. */
export function employeeIdentityColor(id:string,index?:number){
 const stableIndex=index??[...id].reduce((hash,char)=>(hash*31+char.charCodeAt(0))>>>0,0)
 return employeeColor(stableIndex)
}
export function themedEmployeeColor(color:string,dark:boolean){
 const index=EMPLOYEE_COLORS.indexOf(color.toLowerCase())
 return index<0?color:dark?EMPLOYEE_DARK_COLORS[index]!:EMPLOYEE_COLORS[index]!
}
