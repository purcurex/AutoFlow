import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator'

export class CollectedAnalyticsQueryDto {
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) from: string
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) to: string
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128) departmentId?: string
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128) ownerId?: string
}

export class DashboardAnalyticsQueryDto extends CollectedAnalyticsQueryDto {
 @IsOptional() @IsIn(['week','month']) comparison?:'week'|'month'
 @IsIn(['department_receipts','salesperson_receipts','order_volume','customer_orders','registrations']) chartId: 'department_receipts'|'salesperson_receipts'|'order_volume'|'customer_orders'|'registrations'
 @IsOptional() @IsString() @MaxLength(128) warehouseCode?:string
 @IsOptional() @Matches(/^[A-Z]{3}$/) currency?:string
 @IsOptional() @IsIn(['fulfillment','stock']) entityType?:string
}

export class DashboardTrendQueryDto extends DashboardAnalyticsQueryDto {
 @IsIn(['department','person','customer','country','warehouse']) dimension: 'department'|'person'|'customer'|'country'|'warehouse'
 @IsString() @MinLength(1) @MaxLength(128) id: string
 @IsIn(['day','week','month']) grain: 'day'|'week'|'month'
}
export type DashboardTrendFocus = Pick<DashboardTrendQueryDto,'dimension'|'id'|'grain'>

export class CustomerContributionQueryDto extends DashboardAnalyticsQueryDto {
 @IsIn(['customer_orders']) chartId: 'customer_orders'
 @IsIn(['department','person']) dimension: 'department'|'person'
 @IsString() @MinLength(1) @MaxLength(128) id: string
}
export type CustomerContributionFocus = Pick<CustomerContributionQueryDto,'dimension'|'id'>
