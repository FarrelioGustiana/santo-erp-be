import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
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
  CustomerCreateRequest,
  CustomerFindAllRequest,
  CustomerFindAllResponse,
  CustomerFindOneRequest,
  CustomerResponse,
  CustomersApiContract,
  CustomerUpdateRequest,
} from './customers.contract.js';
import { CustomersService } from './customers.service.js';

const notFound = { type: ErrorResponse, description: 'customer_not_found' };

@ApiTags('Customers')
@Controller('customers')
export class CustomersController implements CustomersApiContract {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermission(PERMISSION.CUSTOMERS_VIEW)
  @ApiOperation({ summary: 'List customers (search, status, type, page)' })
  @ApiOkPageEnvelope(CustomerResponse)
  findAll(
    @Query() params: CustomerFindAllRequest,
  ): Promise<CustomerFindAllResponse> {
    return this.customersService.findAll(params);
  }

  @Get(':customerId')
  @RequirePermission(PERMISSION.CUSTOMERS_VIEW)
  @ApiOperation({ summary: 'One customer' })
  @ApiOkEnvelope(CustomerResponse)
  @ApiNotFoundResponse(notFound)
  findOne(@Param() path: CustomerFindOneRequest): Promise<CustomerResponse> {
    return this.customersService.findOne(path.customerId);
  }

  @Post()
  @RequirePermission(PERMISSION.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Add a customer' })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        { properties: { payload: { $ref: getSchemaPath(CustomerResponse) } } },
      ],
    },
  })
  create(
    @Body() params: CustomerCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<CustomerResponse> {
    return this.customersService.create(params, user);
  }

  @Put(':customerId')
  @RequirePermission(PERMISSION.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Replace a customer’s details' })
  @ApiOkEnvelope(CustomerResponse)
  @ApiNotFoundResponse(notFound)
  update(
    @Param() path: CustomerFindOneRequest,
    @Body() params: CustomerUpdateRequest,
  ): Promise<CustomerResponse> {
    return this.customersService.update(path.customerId, params);
  }

  @Post(':customerId/activate')
  @HttpCode(200)
  @RequirePermission(PERMISSION.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Offer the customer on the sale screen again' })
  @ApiOkEnvelope(CustomerResponse)
  @ApiNotFoundResponse(notFound)
  activate(@Param() path: CustomerFindOneRequest): Promise<CustomerResponse> {
    return this.customersService.setActive(path.customerId, true);
  }

  @Post(':customerId/deactivate')
  @HttpCode(200)
  @RequirePermission(PERMISSION.CUSTOMERS_MANAGE)
  @ApiOperation({ summary: 'Stop offering the customer (old sales keep it)' })
  @ApiOkEnvelope(CustomerResponse)
  @ApiNotFoundResponse(notFound)
  deactivate(@Param() path: CustomerFindOneRequest): Promise<CustomerResponse> {
    return this.customersService.setActive(path.customerId, false);
  }
}
