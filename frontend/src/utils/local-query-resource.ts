/** Names match the server's published dependency versions. Unknown routes keep global invalidation. */
export function localQueryResource(endpoint:string,params:object={}):string|undefined {
 const p=params as {chartId?:string}
 if(endpoint.includes('/fulfillment-orders'))return 'fulfillment'
 if(endpoint.includes('/stock-orders'))return 'stock'
 if(endpoint.includes('/rma-orders'))return 'rma'
 if(endpoint.includes('/receipt-notices'))return 'receipt'
 if(endpoint.includes('/purchase-returns'))return 'returns'
 if(endpoint.includes('/purchase-groups'))return 'purchase'
 if(endpoint.startsWith('/workbench/analytics/freight'))return 'freight'
 if(endpoint.startsWith('/workbench/analytics/'))return p.chartId==='registrations'?'registrations':'performance'
 if(endpoint==='/workbench/dashboard-counts'||endpoint==='/autoflow/integrations/fop/dashboard')return 'dashboard'
 return undefined
}
export function queryDataVersion(access:{version?:string;dataVersions?:Record<string,string>},endpoint:string,params:object={}){
 const resource=localQueryResource(endpoint,params)
 return resource&&access.dataVersions?.[resource]||access.version
}
