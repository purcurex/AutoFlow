import api from './index'
export interface AllocationInventoryRow {
  id: string; sku: string; name: string; warehouseCode: string | null; warehouse: string
  customer: { id: string | null; name: string } | null
  pool?: 'unknown'|'customer'|'public'; baseUnit?:string|null; onHand: number | null; occupied: number | null; free: number | null
}
export interface AllocationInventoryPage { items: AllocationInventoryRow[]; total: number; page: number; pageSize: number; asOf: string; source: 'mock' | 'fop' }
export type AllocationInventoryQuery = ({ mode: 'selected'; orderIds: string[] } | { mode: 'search'; search: string }) & { orderSource?: 'stock' | 'fulfillment'; workbenchRole?: 'sales'|'dispatch'|'procurement'|'allocation'|'warehouse'; customerSearch?:string; queue?: 'allocation' | 'shipping'; warehouseCode?: string; page: number; pageSize: number }
export const getAllocationInventory = (query: AllocationInventoryQuery) => api.post<AllocationInventoryPage, AllocationInventoryPage>('/autoflow/integrations/fop/allocation-inventory/query', query)
