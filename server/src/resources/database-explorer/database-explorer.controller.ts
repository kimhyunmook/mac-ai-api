import { ChatOwner } from '../auth/chat-owner.guard';
import { ValidateRequest } from '../../common/validate-request';
import { Controller, Body, Delete, Get, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseExplorerService } from './database-explorer.service';
import {
  BrowseDto,
  CreateTableDto,
  RenameTableDto,
  DropTableDto,
  InsertRecordDto,
  UpdateRecordDto,
  DeleteRecordDto,
} from './dto/database-explorer.dto';
@ApiTags('database-explorer')
@ValidateRequest()
@Controller('api/admin/database')
export class DatabaseExplorerController {
  constructor(private readonly service: DatabaseExplorerService) {}

  @Get()
  browse(@ChatOwner() owner: number, @Query() q: BrowseDto) {
    return this.service.browse(owner, q);
  }

  @Post('tables')
  create(@Body() body: CreateTableDto) {
    return this.service.create(body);
  }

  @Patch('tables')
  rename(@Body() body: RenameTableDto) {
    return this.service.rename(body);
  }

  @Delete('tables')
  drop(@Body() body: DropTableDto) {
    return this.service.drop(body);
  }

  @Post('records')
  insert(@Body() body: InsertRecordDto) {
    return this.service.write(body);
  }

  @Patch('records')
  update(@Body() body: UpdateRecordDto) {
    return this.service.write(body);
  }

  @Delete('records')
  remove(@Body() body: DeleteRecordDto) {
    return this.service.write(body);
  }
}
