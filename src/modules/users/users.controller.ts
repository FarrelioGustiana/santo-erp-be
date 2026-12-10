import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { RequirePermission } from '../auth/permission.policy.js';
import {
  UserAccountResponse,
  UserCreateRequest,
  UserFindOneRequest,
  UserLoadoutRequest,
  UserPasswordRequest,
  UsersApiContract,
} from './users.contract.js';
import { UsersService } from './users.service.js';

const notFound = { type: ErrorResponse, description: 'user_not_found' };

/** Everything here needs `users.manage`, as the old functions and Edge Functions did. */
@ApiTags('Users')
@Controller('users')
export class UsersController implements UsersApiContract {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary: 'Every account: enabled first, then set-up, type and email',
  })
  @ApiOkEnvelope(UserAccountResponse, { isArray: true })
  findAll(@CurrentUser() user: AuthUser): Promise<UserAccountResponse[]> {
    return this.usersService.findAll(user);
  }

  @Post()
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary: 'Create an employee account on the Karyawan loadout',
  })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        {
          properties: { payload: { $ref: getSchemaPath(UserAccountResponse) } },
        },
      ],
    },
  })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'email_taken, employee_loadout_missing',
  })
  create(
    @Body() params: UserCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<UserAccountResponse> {
    return this.usersService.create(params, user);
  }

  @Post(':userId/password')
  @HttpCode(200)
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary: 'Set an employee’s password (signs them out everywhere)',
    description: 'Owner accounts are refused (409 owner_protected).',
  })
  @ApiOkEnvelope(SimpleResponse)
  @ApiNotFoundResponse(notFound)
  async setPassword(
    @Param() path: UserFindOneRequest,
    @Body() params: UserPasswordRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<{ isSuccess: boolean }> {
    await this.usersService.setPassword(path.userId, params.newPassword, user);
    return { isSuccess: true };
  }

  @Post(':userId/disable')
  @HttpCode(200)
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary:
      'Disable an account (not yourself, not an owner); signs it out everywhere',
  })
  @ApiOkEnvelope(UserAccountResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'cannot_change_self, owner_protected',
  })
  disable(
    @Param() path: UserFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<UserAccountResponse> {
    return this.usersService.setDisabled(path.userId, true, user);
  }

  @Post(':userId/enable')
  @HttpCode(200)
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({ summary: 'Enable a disabled account again' })
  @ApiOkEnvelope(UserAccountResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'cannot_change_self, owner_protected',
  })
  enable(
    @Param() path: UserFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<UserAccountResponse> {
    return this.usersService.setDisabled(path.userId, false, user);
  }

  @Put(':userId/loadout')
  @RequirePermission(PERMISSION.USERS_MANAGE)
  @ApiOperation({
    summary:
      'Give an account another loadout (not yourself, not an owner, never Owner)',
  })
  @ApiOkEnvelope(UserAccountResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'cannot_change_self, owner_protected, owner_loadout_protected',
  })
  setLoadout(
    @Param() path: UserFindOneRequest,
    @Body() params: UserLoadoutRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<UserAccountResponse> {
    return this.usersService.setLoadout(path.userId, params.loadoutId, user);
  }
}
