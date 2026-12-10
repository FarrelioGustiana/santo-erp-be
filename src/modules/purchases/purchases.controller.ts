import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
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
import { RequirePermission } from '../auth/permission.policy.js';
import {
  PurchaseCreateRequest,
  PurchaseFindAllRequest,
  PurchaseFindAllResponse,
  PurchaseFindOneRequest,
  PurchaseResponse,
  PurchasesApiContract,
} from './purchases.contract.js';
import { PurchasesService } from './purchases.service.js';

@ApiTags('Purchases')
@Controller('purchases')
export class PurchasesController implements PurchasesApiContract {
  constructor(private readonly purchasesService: PurchasesService) {}

  @Post()
  @RequirePermission(PERMISSION.PURCHASES_CREATE)
  @ApiOperation({
    summary:
      'Record a purchase (stock goes up; safe to retry with the same requestKey)',
    description:
      'With `costUpdates` the products’ cost prices change in the same step; that needs `products.manage_cost`. Returns the saved purchase.',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        { properties: { payload: { $ref: getSchemaPath(PurchaseResponse) } } },
      ],
    },
  })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'cost_changed, retry_conflict',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description: 'validation_error, product_unavailable, cost_update_mismatch',
  })
  create(
    @Body() params: PurchaseCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PurchaseResponse> {
    return this.purchasesService.create(params, user);
  }

  @Get()
  @RequirePermission(PERMISSION.PURCHASES_VIEW_HISTORY)
  @ApiOperation({
    summary: 'List purchases between two days, newest first (search, page)',
  })
  @ApiOkPageEnvelope(PurchaseResponse)
  findAll(
    @Query() params: PurchaseFindAllRequest,
  ): Promise<PurchaseFindAllResponse> {
    return this.purchasesService.findAll(params);
  }

  @Get(':purchaseId')
  @RequirePermission(PERMISSION.PURCHASES_VIEW_HISTORY)
  @ApiOperation({ summary: 'One purchase with its lines' })
  @ApiOkEnvelope(PurchaseResponse)
  @ApiNotFoundResponse({
    type: ErrorResponse,
    description: 'purchase_not_found',
  })
  findOne(@Param() path: PurchaseFindOneRequest): Promise<PurchaseResponse> {
    return this.purchasesService.findOne(path.purchaseId);
  }
}
