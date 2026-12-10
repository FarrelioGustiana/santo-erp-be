import { Module } from '@nestjs/common';
import { ProfitReportController } from './profitReport.controller.js';
import { ProfitReportService } from './profitReport.service.js';

@Module({
  controllers: [ProfitReportController],
  providers: [ProfitReportService],
})
export class ProfitReportModule {}
