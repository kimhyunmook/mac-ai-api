import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { EngineModule } from '../engine/engine.module';
import { SessionsController } from './sessions.controller';
import { SessionsRepository } from './sessions.repository';
import { SessionsService } from './sessions.service';
@Module({
  imports: [DatabaseModule, EngineModule],
  controllers: [SessionsController],
  providers: [SessionsRepository, SessionsService],
  exports: [SessionsService],
})
export class SessionsModule {}
