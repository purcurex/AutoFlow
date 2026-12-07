import {opportunityOptions} from './opportunity-rules'
import {normalizeShippingCountry} from '../fop-data/shipping-country'
const english=new Intl.DisplayNames(['en'],{type:'region'})
const names=Object.fromEntries(opportunityOptions().countries.flatMap(c=>[[c.label.toLowerCase(),c.value],[(english.of(c.value)||c.value).toLowerCase(),c.value],[c.value.toLowerCase(),c.value]]))
export function customerCountry(code:unknown,name:unknown):string {
 return normalizeShippingCountry(code)||(typeof name==='string'?names[name.trim().toLowerCase()]:'')||''
}
const literal=(value:string)=>`'${value.replace(/'/g,"''")}'`
// FOP country.number is often an internal code such as 002, not an ISO code.
export const customerCountrySql=`coalesce((${literal(JSON.stringify(names))}::jsonb)->>lower(btrim(customer.country_code)),(${literal(JSON.stringify(names))}::jsonb)->>lower(btrim(customer.country_name)),'')`
