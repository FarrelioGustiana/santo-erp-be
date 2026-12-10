import { Module } from '@nestjs/common';
import { PaymentMethodsController } from './paymentMethods.controller.js';
import { PaymentMethodsService } from './paymentMethods.service.js';

@Module({
  controllers: [PaymentMethodsController],
  providers: [PaymentMethodsService],
  exports: [PaymentMethodsService],
})
export class PaymentMethodsModule {}
