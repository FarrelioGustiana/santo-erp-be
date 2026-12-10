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
  LoadoutCreateRequest,
  LoadoutFindOneRequest,
  LoadoutPermissionsRequest,
  LoadoutResponse,
  LoadoutsApiContract,
  PermissionResponse,
} from './loadouts.contract.js';
import { LoadoutsService } from './loadouts.service.js';

const notFound = { type: ErrorResponse, description: 'loadout_not_found' };

/** Everything here needs `loadouts.manage`, as the old row policies and functions did. */
@ApiTags('Loadouts')
@Controller('loadouts')
export class LoadoutsController implements LoadoutsApiContract {
  constructor(private readonly loadoutsService: LoadoutsService) {}

  @Get()
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({
    summary: 'Every loadout with its rights and how many accounts use it',
  })
  @ApiOkEnvelope(LoadoutResponse, { isArray: true })
  findAll(): Promise<LoadoutResponse[]> {
    return this.loadoutsService.findAll();
  }

  @Get('permissions')
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({
    summary: 'The permission catalog (key, category, label), in display order',
  })
  @ApiOkEnvelope(PermissionResponse, { isArray: true })
  permissions(): Promise<PermissionResponse[]> {
    return this.loadoutsService.permissions();
  }

  @Get(':loadoutId')
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({ summary: 'One loadout' })
  @ApiOkEnvelope(LoadoutResponse)
  @ApiNotFoundResponse(notFound)
  findOne(@Param() path: LoadoutFindOneRequest): Promise<LoadoutResponse> {
    return this.loadoutsService.findOne(path.loadoutId);
  }

  @Post()
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({ summary: 'Create a loadout with a set of rights' })
  @ApiCreatedResponse({
    schema: {
      allOf: [
        { $ref: getSchemaPath(BaseResponse) },
        { properties: { payload: { $ref: getSchemaPath(LoadoutResponse) } } },
      ],
    },
  })
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'loadout_name_taken',
  })
  create(
    @Body() params: LoadoutCreateRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<LoadoutResponse> {
    return this.loadoutsService.create(params, user);
  }

  @Put(':loadoutId/permissions')
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({
    summary:
      'Replace a loadout’s rights (not Owner); its accounts get them on their next request',
  })
  @ApiOkEnvelope(LoadoutResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({ type: ErrorResponse, description: 'loadout_system' })
  replacePermissions(
    @Param() path: LoadoutFindOneRequest,
    @Body() params: LoadoutPermissionsRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<LoadoutResponse> {
    return this.loadoutsService.replacePermissions(
      path.loadoutId,
      params.permissionKeys,
      user,
    );
  }

  @Delete(':loadoutId')
  @RequirePermission(PERMISSION.LOADOUTS_MANAGE)
  @ApiOperation({
    summary: 'Delete a loadout that is not built in and that no account uses',
  })
  @ApiOkEnvelope(SimpleResponse)
  @ApiNotFoundResponse(notFound)
  @ApiConflictResponse({
    type: ErrorResponse,
    description: 'loadout_system, loadout_in_use',
  })
  async delete(
    @Param() path: LoadoutFindOneRequest,
    @CurrentUser() user: AuthUser,
  ): Promise<{ isSuccess: boolean }> {
    await this.loadoutsService.delete(path.loadoutId, user);
    return { isSuccess: true };
  }
}
