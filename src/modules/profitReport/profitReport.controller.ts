import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { BaseResponse } from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { RequireOwner } from '../auth/permission.policy.js';
import {
  ProfitReportApiContract,
  ProfitReportRequest,
  ProfitReportResponse,
} from './profitReport.contract.js';
import { ProfitReportService } from './profitReport.service.js';

@ApiTags('Profit report')
@Controller('profit-report')
export class ProfitReportController implements ProfitReportApiContract {
  constructor(private readonly profitReportService: ProfitReportService) {}

  @Get()
  @RequireOwner()
  @ApiOperation({
    summary: 'Owner: revenue, cost and profit per product between two days',
    description:
      'Search, status and sort apply to the rows; the summary covers the whole period.',
  })
  @ApiOkResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        {
          properties: {
            payload: { $ref: getSchemaPath(ProfitReportResponse) },
          },
        },
      ],
    },
  })
  findAll(
    @Query() params: ProfitReportRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<ProfitReportResponse> {
    return this.profitReportService.findAll(params, user);
  }
}
