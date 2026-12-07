import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import {
  HealthCheckResponse,
  HealthDatabaseStatus,
} from './health.contract.js';

type DatabaseInfoRow = { database: string; server_version: string };

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(@InjectConnection() private readonly sequelize: Sequelize) {}

  async check(): Promise<HealthCheckResponse> {
    const database = await this.checkDatabase();

    return {
      status: database.status === 'up' ? 'ok' : 'error',
      uptimeSeconds: Math.round(process.uptime()),
      database,
    };
  }

  private async checkDatabase(): Promise<HealthDatabaseStatus> {
    const startedAt = Date.now();

    try {
      const rows = await this.sequelize.query<DatabaseInfoRow>(
        "select current_database() as database, current_setting('server_version') as server_version",
        { type: QueryTypes.SELECT },
      );

      return {
        status: 'up',
        database: rows[0]?.database,
        serverVersion: rows[0]?.server_version,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Database health check failed: ${message}`);

      return { status: 'down', error: message };
    }
  }
}
