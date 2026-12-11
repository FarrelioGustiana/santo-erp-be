import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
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
import { ApiOkEnvelope } from '../../common/apiEnvelope.decorator.js';
import {
  BaseResponse,
  ErrorResponse,
  SimpleResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import {
  RequireAnyPermission,
  RequireOwner,
} from '../auth/permission.policy.js';
import { CAN_USE_RECEIPTS } from '../receipts/receipts.contract.js';
import {
  PrinterFindOneRequest,
  PrinterRequest,
  PrinterResponse,
  PrintingApiContract,
  PrintJobRequest,
  PrintJobResponse,
  PrintSetupResponse,
  WorkerConfigRequest,
  WorkerConfigResponse,
} from './printing.contract.js';
import { PrintingService } from './printing.service.js';

const created = (model: string) => ({
  schema: {
    allOf: [
      { $ref: getSchemaPath(BaseResponse) },
      { properties: { payload: { $ref: getSchemaPath(model) } } },
    ],
  },
});
const notFound = { type: ErrorResponse, description: 'printer_not_found' };

/**
 * Printer settings are owner-only, as the old `is_receipt_printer_admin` policies were. Printing
 * itself is for receipt users (`sales.create` or `sales.view_history`).
 */
@ApiTags('Printing')
@Controller('printing')
export class PrintingController implements PrintingApiContract {
  constructor(private readonly printingService: PrintingService) {}

  @Get('printers')
  @RequireOwner()
  @ApiOperation({ summary: 'Receipt printers, default first' })
  @ApiOkEnvelope(PrinterResponse, { isArray: true })
  findPrinters(): Promise<PrinterResponse[]> {
    return this.printingService.findPrinters();
  }

  @Post('printers')
  @RequireOwner()
  @ApiOperation({
    summary: 'Add a printer',
    description: 'The first active printer becomes the default.',
  })
  @ApiCreatedResponse(created(PrinterResponse.name))
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'printer_name_taken',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description: 'validation_error or default_printer_inactive',
  })
  createPrinter(
    @Body() params: PrinterRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PrinterResponse> {
    return this.printingService.createPrinter(params, user);
  }

  @Put('printers/:printerId')
  @RequireOwner()
  @ApiOperation({ summary: 'Edit a printer' })
  @ApiOkEnvelope(PrinterResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'printer_name_taken',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description: 'validation_error or default_printer_inactive',
  })
  updatePrinter(
    @Param() path: PrinterFindOneRequest,
    @Body() params: PrinterRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PrinterResponse> {
    return this.printingService.updatePrinter(path.printerId, params, user);
  }

  @Delete('printers/:printerId')
  @RequireOwner()
  @ApiOperation({ summary: 'Remove a printer' })
  @ApiOkEnvelope(SimpleResponse)
  @ApiNotFoundResponse(notFound)
  async deletePrinter(
    @Param() path: PrinterFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SimpleResponse> {
    await this.printingService.deletePrinter(path.printerId, user);
    return { isSuccess: true };
  }

  @Get('worker-config')
  @RequireOwner()
  @ApiOperation({ summary: 'Print worker address, token and queue switch' })
  @ApiOkEnvelope(WorkerConfigResponse)
  workerConfig(): Promise<WorkerConfigResponse> {
    return this.printingService.workerConfig();
  }

  @Put('worker-config')
  @RequireOwner()
  @ApiOperation({ summary: 'Save the print worker settings' })
  @ApiOkEnvelope(WorkerConfigResponse)
  saveWorkerConfig(
    @Body() params: WorkerConfigRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkerConfigResponse> {
    return this.printingService.saveWorkerConfig(params, user);
  }

  @Get('setup')
  @RequireAnyPermission(...CAN_USE_RECEIPTS)
  @ApiOperation({
    summary: 'How to print a receipt now',
    description:
      'Replaces reading `print_worker_config`. The worker token is only included in `direct` mode.',
  })
  @ApiOkEnvelope(PrintSetupResponse)
  setup(): Promise<PrintSetupResponse> {
    return this.printingService.setup();
  }

  @Post('jobs')
  @RequireAnyPermission(...CAN_USE_RECEIPTS)
  @ApiOperation({
    summary: 'Queue a receipt for the print worker',
    description:
      'Only while the queue is on. Replaces the insert into `print_queue`.',
  })
  @ApiCreatedResponse(created(PrintJobResponse.name))
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'print_queue_disabled',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponse,
    description: 'validation_error (including a raster of the wrong size)',
  })
  queueJob(
    @Body() params: PrintJobRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PrintJobResponse> {
    return this.printingService.queueJob(params, user);
  }
}
