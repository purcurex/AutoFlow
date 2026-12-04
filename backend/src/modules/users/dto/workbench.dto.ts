import { taskStatuses, type TaskStatus } from '../../fop-data/workbench-status'
import { procurementStages, type ProcurementStage } from '../../fop-data/procurement-stage'
import { Transform, Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator'
import { WORKBENCH_ROLES, WorkbenchRole } from '../workbench-role'
import { ACCOUNT_ROLES, AccountRole } from '../account-role'

export class ListWorkbenchAccountsDto {
  @IsOptional()
  @IsIn(ACCOUNT_ROLES)
  accountRole?: AccountRole

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string
}

export class UpdateWorkbenchRolesDto {
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsIn(WORKBENCH_ROLES, { each: true })
  workbenchRoles: WorkbenchRole[]
}

export const FULFILLMENT_QUEUE_ROLES = {
  unpaid: 'sales',
  review: 'sales',
  exceptions: 'sales',
  procurement: 'procurement',
  procurement_shipping: 'procurement',
  allocation: 'allocation',
  allocation_review: 'allocation',
  dispatch: 'dispatch',
  shipping: 'warehouse',
} as const

export const FULFILLMENT_SORT_FIELDS = ['completedAt', 'paidAt', 'reviewedAt', 'consumerPaidAt', 'dispatchDocumentStatus', 'allocationDocumentStatus', 'stockReadiness', 'allocationReviewStatus', 'outboundStatus'] as const
export type FulfillmentSortBy = typeof FULFILLMENT_SORT_FIELDS[number]

export class CompletionFiltersDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  refresh?: boolean

  @IsOptional()
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @IsBoolean()
  completed?: boolean
}

export class FulfillmentOrderFiltersDto extends CompletionFiltersDto {
  @IsOptional()
  @IsIn(['unfulfilled','fulfilled','unpurchased','purchased','unallocated','allocated','unshipped','shipped'])
  fulfillmentStage?: string

  @IsOptional()
  @IsIn(['A', 'B'])
  billStatus?: 'A' | 'B'

  @IsOptional()
  @IsIn(['linked', 'unlinked'])
  skuAssociation?: 'linked' | 'unlinked'

  @IsOptional()
  @IsIn(['all', '1w', '1m', '3m'])
  timeRange?: 'all' | '1w' | '1m' | '3m'

  @IsOptional()
  @IsString()
  @MaxLength(2)
  shippingCountryCode?: string

  @IsOptional()
  @IsIn(['HZ', 'SZ'])
  warehouseCode?: 'HZ' | 'SZ'

  @IsOptional()
  @IsIn(procurementStages)
  procurementStage?: ProcurementStage

  @IsOptional()
  @IsIn(['full_payment', 'deposit', 'direct'])
  procurementSource?: 'full_payment' | 'deposit' | 'direct'

  @IsOptional()
  @IsIn(taskStatuses)
  taskStatus?: TaskStatus

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string

  @IsOptional()
  @IsIn(FULFILLMENT_SORT_FIELDS)
  sortBy?: FulfillmentSortBy

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc'

  @IsOptional()
  @IsIn(['asc', 'desc'])
  paidAtOrder?: 'asc' | 'desc' = 'desc'

  @IsOptional()
  @IsIn(['all', 'pending_review', 'pending_outbound'])
  warehouseStage?: 'all' | 'pending_review' | 'pending_outbound'

  @IsIn(Object.keys(FULFILLMENT_QUEUE_ROLES))
  queue: keyof typeof FULFILLMENT_QUEUE_ROLES

  @IsOptional()
  @IsIn(WORKBENCH_ROLES)
  workbenchRole?: WorkbenchRole

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderNumber?: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  departmentId?: string

  @IsOptional()
  @IsString()
  @MaxLength(128)
  ownerId?: string
}

export class ListFulfillmentOrdersDto extends FulfillmentOrderFiltersDto {
  @IsOptional()
  @IsIn(['count'])
  projection?: 'count'

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  pageSize = 1000
}

export class ExportFulfillmentOrdersDto extends FulfillmentOrderFiltersDto {
  @IsIn(['selected', 'filtered'])
  mode: 'selected' | 'filtered'

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(128, { each: true })
  orderIds?: string[]
}
