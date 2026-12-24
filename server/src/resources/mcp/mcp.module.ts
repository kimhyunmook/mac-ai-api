import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { EngineModule } from '../engine/engine.module';
import { SkillsModule } from '../skills/skills.module';
import { McpController } from './mcp.controller';
import { McpRepository } from './mcp.repository';
import { McpService } from './mcp.service';
@Module({
  imports: [DatabaseModule, EngineModule, SkillsModule],
  controllers: [McpController],
  providers: [McpRepository, McpService],
})
export class McpModule {}
