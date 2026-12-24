import { ValidateRequest } from '../../common/validate-request';
import { Controller, Body, Delete, Get, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { KnowledgeService } from './knowledge.service';
import {
  KnowledgeQueryDto,
  CreateDocumentDto,
  UpdateDocumentDto,
  DocumentVersionDto,
} from './dto/knowledge.dto';
@ApiTags('knowledge')
@ValidateRequest()
@Controller('api/admin/knowledge')
export class KnowledgeController {
  constructor(private readonly service: KnowledgeService) {}

  @Get()
  read(@Query() q: KnowledgeQueryDto) {
    return this.service.read(q.id);
  }

  @Post()
  create(@Body() body: CreateDocumentDto) {
    return this.service.create(body);
  }

  @Put()
  update(@Body() body: UpdateDocumentDto) {
    return this.service.update(body);
  }

  @Delete()
  remove(@Body() body: DocumentVersionDto) {
    return this.service.remove(body);
  }
}
