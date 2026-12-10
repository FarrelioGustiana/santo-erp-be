import { Module } from '@nestjs/common';
import { LoadoutsController } from './loadouts.controller.js';
import { LoadoutsService } from './loadouts.service.js';

@Module({
  controllers: [LoadoutsController],
  providers: [LoadoutsService],
})
export class LoadoutsModule {}
