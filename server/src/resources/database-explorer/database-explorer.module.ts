import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { DatabaseExplorerController } from './database-explorer.controller';
import { DatabaseExplorerRepository } from './database-explorer.repository';
import { DatabaseExplorerService } from './database-explorer.service';
@Module({
  imports: [DatabaseModule],
  controllers: [DatabaseExplorerController],
  providers: [DatabaseExplorerRepository, DatabaseExplorerService],
})
export class DatabaseExplorerModule {}
