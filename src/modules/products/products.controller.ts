import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiOkEnvelope,
  ApiOkPageEnvelope,
} from '../../common/apiEnvelope.decorator.js';
import { ErrorResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RequirePermission } from '../auth/permission.policy.js';
import {
  ProductFindAllRequest,
  ProductFindAllResponse,
  ProductFindOneRequest,
  ProductResponse,
  ProductsApiContract,
  ProductSummaryRequest,
  ProductSummaryResponse,
} from './products.contract.js';
import { ProductsService } from './products.service.js';

@ApiTags('Products')
@Controller('products')
export class ProductsController implements ProductsApiContract {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @RequirePermission(PERMISSION.PRODUCTS_VIEW)
  @ApiOperation({
    summary: 'List products (search, filter, sort, page)',
    description:
      '`buyPrice` is null unless the caller has `products.view_cost`.',
  })
  @ApiOkPageEnvelope(ProductResponse)
  findAll(
    @Query() params: ProductFindAllRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductFindAllResponse> {
    return this.productsService.findAll(params, user);
  }

  // Declared before ':productId' so "summary" is not taken for an id.
  @Get('summary')
  @RequirePermission(PERMISSION.PRODUCTS_VIEW)
  @ApiOperation({ summary: 'Product count and low-stock count' })
  @ApiOkEnvelope(ProductSummaryResponse)
  summary(
    @Query() params: ProductSummaryRequest,
  ): Promise<ProductSummaryResponse> {
    return this.productsService.summary(params.status);
  }

  @Get(':productId')
  @RequirePermission(PERMISSION.PRODUCTS_VIEW)
  @ApiOperation({ summary: 'One product, active or archived' })
  @ApiOkEnvelope(ProductResponse)
  @ApiNotFoundResponse({
    type: ErrorResponse,
    description: 'product_not_found',
  })
  findOne(
    @Param() params: ProductFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductResponse> {
    return this.productsService.findOne(params.productId, user);
  }
}
