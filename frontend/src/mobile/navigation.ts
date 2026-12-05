import type { WorkbenchRole } from '@/utils/workbench'
export const mobileNavigation = [
 { id:'home', label:'首页', path:'/m', icon:'home' },
 { id:'analysis', label:'分析', path:'/m/analysis', icon:'chart' },
 { id:'workbench', label:'工作台', path:'/m/workbenches', icon:'work' },
 { id:'customers', label:'客户', path:'/m/customers', icon:'users' },
 { id:'me', label:'我的', path:'/m/me', icon:'user' },
] as const
export const isMobilePath = (path:string) => /^\/m(?:\/|$|\?)/.test(path)
export function mobilePath(path:string):string {
 if(!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '/m'
 if(isMobilePath(path)) return path
 if(path==='/' || path.split('?')[0]==='/dashboard') return '/m'
 return `/m${path}`
}
export const mobileLoginLocation=(redirect:string)=>({path:'/m/login',query:{redirect}})
export function mobileTab(path:string){
 if(/^\/m\/(analysis|dashboard)/.test(path))return 'analysis'
 if(/^\/m\/(workbench|workflows)/.test(path))return 'workbench'
 if(/^\/m\/(customers|leads|opportunities|follow-ups|outreach|quotes)/.test(path))return 'customers'
 if(path==='/m'||path==='/m/')return 'home'
 return 'me'
}
export const mobileQueues:Record<WorkbenchRole,{queue:string;label:string;caption:string}[]>={
 sales:[{queue:'unpaid',label:'待支付',caption:'未关联 SKU · 待支付'},{queue:'review',label:'待审核',caption:'已支付 · 暂存或已提交'},{queue:'completed',label:'已审核',caption:'审核完成的履约订单'},{queue:'stock',label:'备货清单',caption:'全款备货 · 押金备货'},{queue:'rma',label:'RMA 售后',caption:'售后处理与退款'},{queue:'exceptions',label:'异常订单',caption:'异常类型与原因'},{queue:'progress',label:'履约进度',caption:'查询订单各阶段'}],
 dispatch:[{queue:'dispatch',label:'待履约',caption:'待履约 · 部分履约'},{queue:'completed',label:'已履约',caption:'已完成履约'}],
 procurement:[{queue:'procurement',label:'待采购',caption:'已支付及后续阶段 · 待采购需求'},{queue:'procurement_shipping',label:'已采购待发货',caption:'采购付款后的发货跟进'},{queue:'stock_procurement',label:'备货待采购',caption:'备货订单采购需求'},{queue:'purchase_returns',label:'采购退货',caption:'实物退货业务'},{queue:'completed',label:'采购完成',caption:'已完成采购的业务记录'}],
 allocation:[{queue:'allocation',label:'待配货',caption:'配货与库存核验'},{queue:'allocation_review',label:'已齐套未审核',caption:'配货审核前待办'},{queue:'completed',label:'配货完成',caption:'已完成配货的业务记录'}],
 warehouse:[{queue:'receipt_notices',label:'待入库',caption:'供应商已发货 · 待收货入库'},{queue:'shipping',label:'待出库',caption:'待打包与出库'},{queue:'purchase_returns',label:'采购退货',caption:'退货出库跟进'},{queue:'completed',label:'已出库',caption:'已完成出库的业务记录'}],
}
export function queuePath(role:WorkbenchRole, queue:string){return `/m/workbench/${role}?queue=${queue}${queue==='unpaid'?'&timeRange=all':['completed','stock'].includes(queue)?'&timeRange=3m':''}`}

export function mobilePageAllowed(path:string){
 return /^\/m(?:\/)?$/.test(path) || /^\/m\/(analysis|workbenches|customers|me|login|settings|workbench-access-denied)$/.test(path) || /^\/m\/workbench\/(sales|dispatch|procurement|allocation|warehouse)(?:\/receipts)?$/.test(path) || /^\/m\/(leads|opportunities|follow-ups)(?:\/[^/]+)?$/.test(path) && !path.endsWith('/new')
}
