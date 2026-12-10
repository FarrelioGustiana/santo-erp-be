import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/** `TokenService` and `PasswordHasher` come from the global `AuthenticationModule`. */
@Module({
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
