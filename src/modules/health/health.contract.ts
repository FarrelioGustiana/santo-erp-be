import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export abstract class HealthApiContract {
  abstract check(): Promise<HealthCheckResponse>;
}

export class HealthDatabaseStatus {
  @ApiProperty({ enum: ['up', 'down'] })
  readonly status: 'up' | 'down';

  @ApiPropertyOptional({ example: 'santo_erp' })
  readonly database?: string;

  @ApiPropertyOptional({ example: '17.5' })
  readonly serverVersion?: string;

  @ApiPropertyOptional({ example: 12 })
  readonly latencyMs?: number;

  @ApiPropertyOptional({ description: 'Present only when status is down.' })
  readonly error?: string;
}

export class HealthCheckResponse {
  @ApiProperty({ enum: ['ok', 'error'] })
  readonly status: 'ok' | 'error';

  @ApiProperty({ example: 256 })
  readonly uptimeSeconds: number;

  @ApiProperty({ type: HealthDatabaseStatus })
  readonly database: HealthDatabaseStatus;
}
