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
  getSchemaPath,
} from '@nestjs/swagger';
import { ApiOkEnvelope } from '../../common/apiEnvelope.decorator.js';
import {
  BaseResponse,
  ErrorResponse,
  SimpleResponse,
} from '../../common/common.contract.js';
import type { AuthUser } from '../auth/auth.contract.js';
import { PERMISSION } from '../auth/permission.constant.js';
import { RequirePermission, RequireSignIn } from '../auth/permission.policy.js';
import {
  PaymentMethodFindAllRequest,
  PaymentMethodFindOneRequest,
  PaymentMethodNameRequest,
  PaymentMethodResponse,
  PaymentMethodsApiContract,
} from './paymentMethods.contract.js';
import { PaymentMethodsService } from './paymentMethods.service.js';

const notFound = {
  type: ErrorResponse,
  description: 'payment_method_not_found',
};

@ApiTags('Payment methods')
@Controller('payment-methods')
export class PaymentMethodsController implements PaymentMethodsApiContract {
  constructor(private readonly paymentMethodsService: PaymentMethodsService) {}

  @Get()
  @RequireSignIn()
  @ApiOperation({
    summary: 'Payment methods, by name',
    description:
      'Active ones for everyone; `status=all` adds inactive ones for `users.manage`.',
  })
  @ApiOkEnvelope(PaymentMethodResponse, { isArray: true })
  findAll(
    @Query() params: PaymentMethodFindAllRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PaymentMethodResponse[]> {
    return this.paymentMethodsService.findAll(params.status, user);
  }

  @Post()
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({ summary: 'Add a payment method' })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        {
          properties: {
            payload: { $ref: getSchemaPath(PaymentMethodResponse) },
          },
        },
      ],
    },
  })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'payment_method_name_taken',
  })
  create(
    @Body() params: PaymentMethodNameRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    return this.paymentMethodsService.create(params.name, user);
  }

  @Put(':paymentMethodId')
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary: 'Rename a payment method (not Cash/QRIS, not once used by a sale)',
  })
  @ApiOkEnvelope(PaymentMethodResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description:
      'payment_method_system, payment_method_in_use or payment_method_name_taken',
  })
  rename(
    @Param() path: PaymentMethodFindOneRequest,
    @Body() params: PaymentMethodNameRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    return this.paymentMethodsService.rename(
      path.paymentMethodId,
      params.name,
      user,
    );
  }

  @Post(':paymentMethodId/activate')
  @HttpCode(200)
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({ summary: 'Offer the payment method on the sale screen' })
  @ApiOkEnvelope(PaymentMethodResponse)
  @ApiNotFoundResponse(notFound)
  activate(
    @Param() path: PaymentMethodFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    return this.paymentMethodsService.setActive(
      path.paymentMethodId,
      true,
      user,
    );
  }

  @Post(':paymentMethodId/deactivate')
  @HttpCode(200)
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({ summary: 'Stop offering the payment method' })
  @ApiOkEnvelope(PaymentMethodResponse)
  @ApiNotFoundResponse(notFound)
  deactivate(
    @Param() path: PaymentMethodFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<PaymentMethodResponse> {
    return this.paymentMethodsService.setActive(
      path.paymentMethodId,
      false,
      user,
    );
  }

  @Delete(':paymentMethodId')
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({ summary: 'Delete an inactive, unused payment method' })
  @ApiOkEnvelope(SimpleResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description:
      'payment_method_system, payment_method_active or payment_method_in_use',
  })
  async delete(
    @Param() path: PaymentMethodFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<SimpleResponse> {
    await this.paymentMethodsService.delete(path.paymentMethodId, user);
    return { isSuccess: true };
  }
}
