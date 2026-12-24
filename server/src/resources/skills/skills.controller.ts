import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkillsService } from './skills.service';

@ApiTags('skills')
@Controller('api/skills')
export class SkillsController {
  constructor(private readonly service: SkillsService) {}
  @Get()
  list() {
    return this.service.list();
  }
}
