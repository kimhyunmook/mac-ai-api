import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { SessionsModule } from '../sessions/sessions.module';
import { InternalController } from './internal.controller';
import { InternalRepository } from './internal.repository';
import { InternalService } from './internal.service';
@Module({
  imports: [DatabaseModule, SessionsModule],
  controllers: [InternalController],
  providers: [InternalRepository, InternalService],
})
export class InternalModule {}
