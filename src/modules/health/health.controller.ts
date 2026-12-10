import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiOkEnvelope } from '../../common/apiEnvelope.decorator.js';
import { ErrorResponse } from '../../common/common.contract.js';
import { ERROR_CODE } from '../../core/error.constant.js';
import { HealthApiContract, HealthCheckResponse } from './health.contract.js';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@Public()
@Controller('health')
export class HealthController implements HealthApiContract {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Liveness and database connectivity' })
  @ApiOkEnvelope(HealthCheckResponse)
  @ApiServiceUnavailableResponse({
    type: ErrorResponse,
    description: 'The database is not reachable.',
  })
  async check(): Promise<HealthCheckResponse> {
    const result = await this.healthService.check();

    if (result.status !== 'ok') {
      throw new ServiceUnavailableException({
        code: ERROR_CODE.SERVICE_UNAVAILABLE,
        message: 'Database is not reachable',
        errors: [result],
      });
    }

    return result;
  }
}
