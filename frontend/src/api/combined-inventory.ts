import api from './index'
import type { StockInventory, StockInventoryPage, StockScope } from './fop-stock'
export interface CombinedInventoryRow extends StockInventory {reservedRecord?:boolean;pool?:'customer'|'public'|'unknown';instantQuantity:number|null;baseUnit?:string|null}
export interface CombinedInventoryPage {items:CombinedInventoryRow[];total:number;owners?:StockInventoryPage['owners'];refreshedAt:string;reservedAt:string|null;currentAt:string|null;errors:{reserved:string|null;current:string|null}}
export const getCombinedInventory=(query:StockScope&{orderSource?:'stock'|'fulfillment';workbenchRole?:string;orderIds?:string[];customerSearch?:string;queue?:string;page?:number;pageSize?:number})=>api.post<CombinedInventoryPage,CombinedInventoryPage>('/autoflow/integrations/fop/inventory/query',query)
