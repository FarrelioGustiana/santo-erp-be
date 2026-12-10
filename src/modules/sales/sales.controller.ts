import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  ApiOkEnvelope,
  ApiOkPageEnvelope,
} from '../../common/apiEnvelope.decorator.js';
import { BaseResponse, ErrorResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RequireOwner, RequirePermission } from '../auth/permission.policy.js';
import {
  SaleAnalyticsResponse,
  SaleCreateRequest,
  SaleDateRangeRequest,
  SaleDetailResponse,
  SaleFindAllRequest,
  SaleFindAllResponse,
  SaleFindOneRequest,
  SaleListItemResponse,
  SaleProfitResponse,
  SaleReviseRequest,
  SalesApiContract,
  SaleSettleResponse,
} from './sales.contract.js';
import { SalesService } from './sales.service.js';

const notFound = { type: ErrorResponse, description: 'sale_not_found' };

/**
 * Reading sales needs `sales.view_revenue`, as the old row policy on `sales` did (`sales.view_history`
 * alone shows receipts, not sales).
 */
@ApiTags('Sales')
@Controller('sales')
export class SalesController implements SalesApiContract {
  constructor(private readonly salesService: SalesService) {}

  @Post()
  @RequirePermission(PERMISSION.SALES_CREATE)
  @ApiOperation({
    summary: 'Record a sale (safe to retry with the same requestKey)',
    description:
      'Takes the stock out and returns the saved sale. The cashier gets this sale back even without `sales.view_revenue`.',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        {
          properties: { payload: { $ref: getSchemaPath(SaleDetailResponse) } },
        },
      ],
    },
  })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'insufficient_stock',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description:
      'validation_error, payment_method_unavailable, customer_unavailable, product_unavailable, cash_insufficient, debt_customer_required',
  })
  create(
    @Body() params: SaleCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SaleDetailResponse> {
    return this.salesService.create(params, user);
  }

  @Get()
  @RequirePermission(PERMISSION.SALES_VIEW_REVENUE)
  @ApiOperation({
    summary: 'List sales between two days (search, payment status, page)',
  })
  @ApiOkPageEnvelope(SaleListItemResponse)
  findAll(@Query() params: SaleFindAllRequest): Promise<SaleFindAllResponse> {
    return this.salesService.findAll(params);
  }

  @Get('analytics')
  @RequirePermission(PERMISSION.SALES_VIEW_REVENUE)
  @ApiOperation({
    summary: 'Totals, profit and top 15 products between two days',
  })
  @ApiOkEnvelope(SaleAnalyticsResponse)
  analytics(
    @Query() params: SaleDateRangeRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SaleAnalyticsResponse> {
    return this.salesService.analytics(params, user);
  }

  @Get('export')
  @RequirePermission(PERMISSION.SALES_VIEW_REVENUE)
  @ApiOperation({
    summary: 'CSV for Excel of the sales between two days (max 366 days)',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  export(@Query() params: SaleDateRangeRequest): Promise<StreamableFile> {
    return this.salesService.export(params);
  }

  @Get(':saleId')
  @RequirePermission(PERMISSION.SALES_VIEW_REVENUE)
  @ApiOperation({ summary: 'One sale with its lines and receipts' })
  @ApiOkEnvelope(SaleDetailResponse)
  @ApiNotFoundResponse(notFound)
  findOne(@Param() path: SaleFindOneRequest): Promise<SaleDetailResponse> {
    return this.salesService.findOne(path.saleId);
  }

  @Post(':saleId/settle')
  @HttpCode(200)
  @RequirePermission(PERMISSION.SALES_SETTLE_DEBT)
  @ApiOperation({ summary: 'Mark an unpaid (Hutang) sale as paid' })
  @ApiOkEnvelope(SaleSettleResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'sale_already_paid',
  })
  settle(
    @Param() path: SaleFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SaleSettleResponse> {
    return this.salesService.settle(path.saleId, user);
  }

  @Put(':saleId/items')
  @RequireOwner()
  @ApiOperation({
    summary: 'Owner: replace the sale’s lines (stock follows the difference)',
    description: 'Refused once the sale has a receipt.',
  })
  @ApiOkEnvelope(SaleDetailResponse)
  @ApiNotFoundResponse(notFound)
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'forbidden' })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'sale_has_receipt, sale_product_removed, insufficient_stock',
  })
  revise(
    @Param() path: SaleFindOneRequest,
    @Body() params: SaleReviseRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SaleDetailResponse> {
    return this.salesService.revise(path.saleId, params.items, user);
  }

  @Get(':saleId/profit')
  @RequireOwner()
  @ApiOperation({ summary: 'Owner: cost, profit and margin of one sale' })
  @ApiOkEnvelope(SaleProfitResponse)
  @ApiNotFoundResponse(notFound)
  profit(
    @Param() path: SaleFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SaleProfitResponse> {
    return this.salesService.profit(path.saleId, user);
  }
}
