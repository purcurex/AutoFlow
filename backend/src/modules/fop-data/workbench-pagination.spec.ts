import { ValidationPipe } from '@nestjs/common'
import { ListFulfillmentOrdersDto } from '../users/dto/workbench.dto'
import { StockOrdersQueryDto } from './fop-stock.dto'
import { RmaQueryDto } from './rma-orders.dto'
import { PurchaseGroupQueryDto } from './procurement-groups.dto'
import { PurchaseReturnQueryDto } from './purchase-returns.dto'
import { ReceiptNoticesQueryDto } from '../workbench-replica/receipt-notices.dto'

const queries = [
  [ListFulfillmentOrdersDto, { queue: 'review' }],
  [StockOrdersQueryDto, {}],
  [RmaQueryDto, {}],
  [PurchaseGroupQueryDto, { queue: 'procurement' }],
  [PurchaseReturnQueryDto, { workbenchRole: 'procurement' }],
  [ReceiptNoticesQueryDto, {}],
] as const
const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })

describe.each(queries)('%p workbench pagination', (metatype, filters) => {
  it('uses 100 rows when an HTTP query omits page size', async () => {
    const result = await pipe.transform({ ...filters }, { type: 'query', metatype })
    expect(result).toMatchObject({ page: 1, pageSize: 100 })
  })
  it.each([20, 200, 500, 1000, 2000])('preserves an explicit %i-row query', async pageSize => {
    const result = await pipe.transform({ ...filters, page: '2', pageSize: String(pageSize) }, { type: 'query', metatype })
    expect(result).toMatchObject({ page: 2, pageSize })
  })
})
