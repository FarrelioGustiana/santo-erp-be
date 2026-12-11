import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { SequelizeModule } from '@nestjs/sequelize';
import { databaseConfig } from './config/database.config.js';
import { validateEnv } from './config/env.validation.js';
import { OutputExceptionFilter } from './core/output.filter.js';
import { OutputInterceptor } from './core/output.interceptor.js';
import { ValidateInputPipe } from './core/validate.pipe.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { LoadoutsModule } from './modules/loadouts/loadouts.module.js';
import { PrintingModule } from './modules/printing/printing.module.js';
import { PaymentMethodsModule } from './modules/paymentMethods/paymentMethods.module.js';
import { ReceiptsModule } from './modules/receipts/receipts.module.js';
import { SalesModule } from './modules/sales/sales.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { ProfitReportModule } from './modules/profitReport/profitReport.module.js';
import { PurchasesModule } from './modules/purchases/purchases.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'santo-erp-be',
    }),
    SequelizeModule.forRootAsync({
      inject: [ConfigService],
      useFactory: databaseConfig,
    }),
    // Before every feature module: its global guards must see each route first.
    AuthModule,
    HealthModule,
    ProductsModule,
    CustomersModule,
    PaymentMethodsModule,
    SalesModule,
    ReceiptsModule,
    PurchasesModule,
    ProfitReportModule,
    UsersModule,
    LoadoutsModule,
    PrintingModule,
  ],
  providers: [
    // Registered as providers (not in main.ts) so tests get them too.
    { provide: APP_INTERCEPTOR, useClass: OutputInterceptor },
    { provide: APP_FILTER, useClass: OutputExceptionFilter },
    { provide: APP_PIPE, useClass: ValidateInputPipe },
  ],
})
export class AppModule {}
