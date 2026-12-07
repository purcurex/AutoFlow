import { customerRegistrationQuery } from './customer-registration-query'
const input={batchId:'b',companyId:'c',employeeIds:['p'],members:[],start:'2026-11-01',end:'2026-12-01',chartId:'registrations',summaryOnly:false}
it('aggregates monthly and weekly employee registrations from the filtered company and owner scope',()=>{
 const q=customerRegistrationQuery(input)
 expect(q.sql).toContain("'registrationPersonMonthly'");expect(q.sql).toContain("'registrationPersonWeekly'")
 expect(q.sql).toContain('FROM filtered WHERE employee_id IS NOT NULL GROUP BY employee_id,department_id')
 expect(q.sql).toContain('f.company_id=$2');expect(q.sql).toContain('m."employeeId"=ANY($3::text[])')
 expect(q.params[2]).toEqual(['p'])
 expect(customerRegistrationQuery({...input,summaryOnly:true}).sql).not.toContain("'registrationPersonMonthly'")
})
