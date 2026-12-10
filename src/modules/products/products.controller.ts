import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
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
import {
  BaseResponse,
  ErrorResponse,
  SimpleResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RequirePermission } from '../auth/permission.policy.js';
import {
  ProductActivityPage,
  ProductActivityResponse,
  ProductCreateRequest,
  ProductFindAllRequest,
  ProductFindAllResponse,
  ProductFindOneRequest,
  ProductHistoryRequest,
  ProductResponse,
  ProductsApiContract,
  ProductStockMovementPage,
  ProductStockMovementResponse,
  ProductSummaryRequest,
  ProductSummaryResponse,
  ProductUpdateRequest,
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

  @Post()
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({
    summary: 'Create a product',
    description:
      'Non-zero cost needs `products.manage_cost`; non-zero sell prices need `products.manage_sell_price`.',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        { properties: { payload: { $ref: getSchemaPath(ProductResponse) } } },
      ],
    },
  })
  @ApiConflictResponse({ type: ErrorResponse, description: 'product_name_taken' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponse, description: 'validation_error' })
  create(
    @Body() params: ProductCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductResponse> {
    return this.productsService.create(params, user);
  }

  @Put(':productId')
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({
    summary: 'Replace a product',
    description:
      'Leave `buyPrice` out to keep the stored cost. Changing a price needs the matching price right.',
  })
  @ApiOkEnvelope(ProductResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'product_not_found' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'product_name_taken' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponse, description: 'validation_error' })
  update(
    @Param() path: ProductFindOneRequest,
    @Body() params: ProductUpdateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductResponse> {
    return this.productsService.update(path.productId, params, user);
  }

  @Post(':productId/archive')
  @HttpCode(200)
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({ summary: 'Archive a product (hide it from the catalog and sales)' })
  @ApiOkEnvelope(ProductResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'product_not_found' })
  archive(
    @Param() path: ProductFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductResponse> {
    return this.productsService.setActive(path.productId, false, user);
  }

  @Post(':productId/restore')
  @HttpCode(200)
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({ summary: 'Restore an archived product' })
  @ApiOkEnvelope(ProductResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'product_not_found' })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'product_name_taken: an active product already has this name',
  })
  restore(
    @Param() path: ProductFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductResponse> {
    return this.productsService.setActive(path.productId, true, user);
  }

  @Delete(':productId')
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({ summary: 'Delete an archived product permanently' })
  @ApiOkEnvelope(SimpleResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'product_not_found' })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'product_not_archived or product_in_use',
  })
  async delete(
    @Param() path: ProductFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SimpleResponse> {
    await this.productsService.delete(path.productId, user);
    return { isSuccess: true };
  }

  @Get(':productId/stock-movements')
  @RequirePermission(PERMISSION.STOCK_VIEW_HISTORY)
  @ApiOperation({ summary: 'Stock changes of a product, newest first' })
  @ApiOkPageEnvelope(ProductStockMovementResponse)
  stockMovements(
    @Param() path: ProductFindOneRequest,
    @Query() params: ProductHistoryRequest,
  ): Promise<ProductStockMovementPage> {
    return this.productsService.stockMovements(path.productId, params);
  }

  @Get(':productId/activity')
  @RequirePermission(PERMISSION.ACTIVITY_VIEW)
  @ApiOperation({ summary: 'Who created, changed, archived or restored a product' })
  @ApiOkPageEnvelope(ProductActivityResponse)
  activity(
    @Param() path: ProductFindOneRequest,
    @Query() params: ProductHistoryRequest,
  ): Promise<ProductActivityPage> {
    return this.productsService.activity(path.productId, params);
  }
}
