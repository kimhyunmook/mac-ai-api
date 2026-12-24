import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { EngineModule } from '../engine/engine.module';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeRepository } from './knowledge.repository';
import { KnowledgeService } from './knowledge.service';
@Module({
  imports: [DatabaseModule, EngineModule],
  controllers: [KnowledgeController],
  providers: [KnowledgeRepository, KnowledgeService],
})
export class KnowledgeModule {}
