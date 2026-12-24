import { APP_GUARD } from '@nestjs/core';
import { ChatOwnerGuard } from './chat-owner.guard';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthController } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  providers: [AuthRepository, AuthService, { provide: APP_GUARD, useClass: ChatOwnerGuard }],
})
export class AuthModule {}
