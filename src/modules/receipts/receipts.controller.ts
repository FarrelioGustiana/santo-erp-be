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
import { RequireAnyPermission } from '../auth/permission.policy.js';
import {
  ReceiptCreateRequest,
  ReceiptFindAllRequest,
  ReceiptFindAllResponse,
  ReceiptFindOneRequest,
  ReceiptResponse,
  ReceiptsApiContract,
} from './receipts.contract.js';
import { ReceiptsService } from './receipts.service.js';

/** The old row policy: cashiers (`sales.create`) and history readers (`sales.view_history`). */
const CAN_USE_RECEIPTS = [
  PERMISSION.SALES_CREATE,
  PERMISSION.SALES_VIEW_HISTORY,
] as const;

@ApiTags('Receipts')
@Controller('receipts')
export class ReceiptsController implements ReceiptsApiContract {
  constructor(private readonly receiptsService: ReceiptsService) {}

  @Post()
  @RequireAnyPermission(...CAN_USE_RECEIPTS)
  @ApiOperation({
    summary:
      'Make a receipt for a sale (every line once; printed prices may differ)',
    description: 'Not idempotent: each call makes a new receipt.',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        { properties: { payload: { $ref: getSchemaPath(ReceiptResponse) } } },
      ],
    },
  })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'sale_not_found' })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description:
      'validation_error, receipt_items_incomplete, receipt_item_mismatch',
  })
  @ApiConflictResponse({ type: ErrorResponse, description: 'retry_conflict' })
  create(
    @Body() params: ReceiptCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ReceiptResponse> {
    return this.receiptsService.create(params, user);
  }

  @Get()
  @RequireAnyPermission(...CAN_USE_RECEIPTS)
  @ApiOperation({
    summary: 'List receipts, newest first (search, saleId, page)',
  })
  @ApiOkPageEnvelope(ReceiptResponse)
  findAll(
    @Query() params: ReceiptFindAllRequest,
  ): Promise<ReceiptFindAllResponse> {
    return this.receiptsService.findAll(params);
  }

  @Get(':receiptId')
  @RequireAnyPermission(...CAN_USE_RECEIPTS)
  @ApiOperation({ summary: 'One receipt with its lines (for reprinting)' })
  @ApiOkEnvelope(ReceiptResponse)
  @ApiNotFoundResponse({
    type: ErrorResponse,
    description: 'receipt_not_found',
  })
  findOne(@Param() path: ReceiptFindOneRequest): Promise<ReceiptResponse> {
    return this.receiptsService.findOne(path.receiptId);
  }
}
