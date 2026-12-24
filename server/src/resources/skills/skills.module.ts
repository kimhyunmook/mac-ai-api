import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { SkillsController } from './skills.controller';
import { SkillsRepository } from './skills.repository';
import { SkillsService } from './skills.service';
@Module({
  imports: [DatabaseModule],
  controllers: [SkillsController],
  providers: [SkillsRepository, SkillsService],
  exports: [SkillsService],
})
export class SkillsModule {}
