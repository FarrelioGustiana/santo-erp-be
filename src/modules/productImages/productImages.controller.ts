import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiCreatedResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { ApiOkEnvelope } from '../../common/apiEnvelope.decorator.js';
import { BaseResponse, ErrorResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RequirePermission } from '../auth/permission.policy.js';
import {
  ProductImageDiscardRequest,
  ProductImageDiscardResponse,
  ProductImagesApiContract,
  ProductImageUploadRequest,
  ProductImageUploadResponse,
} from './productImages.contract.js';
import { ProductImagesService } from './productImages.service.js';
import { PerUserThrottlerGuard } from './productImages.throttle.js';

@ApiTags('Products')
@Controller('products/images')
export class ProductImagesController implements ProductImagesApiContract {
  constructor(private readonly productImagesService: ProductImagesService) {}

  @Post('uploads')
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @UseGuards(PerUserThrottlerGuard)
  @ApiOperation({
    summary: 'Upload links for a product photo pair (display + original JPEG)',
    description:
      'PUT each file to its link with the given headers, then save the product with the two ' +
      '`path` values. Links expire after 10 minutes and accept only the declared size.',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        {
          properties: {
            payload: { $ref: getSchemaPath(ProductImageUploadResponse) },
          },
        },
      ],
    },
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponse,
    description: '`photo_storage_off` or `photo_storage_unavailable`',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponse,
    description: 'More than 60 link pairs in an hour from one account.',
  })
  createUploads(
    @Body() params: ProductImageUploadRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductImageUploadResponse> {
    return this.productImagesService.createUploads(params, user);
  }

  @Post('discard')
  @HttpCode(200)
  @RequirePermission(PERMISSION.PRODUCTS_MANAGE)
  @ApiOperation({
    summary: 'Remove your own uploads that were never saved on a product',
  })
  @ApiOkEnvelope(ProductImageDiscardResponse)
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  discard(
    @Body() params: ProductImageDiscardRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProductImageDiscardResponse> {
    return this.productImagesService.discard(params, user);
  }
}
