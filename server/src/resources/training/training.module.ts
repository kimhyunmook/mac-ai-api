import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { TrainingController } from './training.controller';
import { TrainingRepository } from './training.repository';
import { TrainingService } from './training.service';
@Module({
  imports: [DatabaseModule],
  controllers: [TrainingController],
  providers: [TrainingRepository, TrainingService],
})
export class TrainingModule {}
