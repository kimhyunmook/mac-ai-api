import { ValidateRequest } from '../../common/validate-request';
import { Controller, Body, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { McpService } from './mcp.service';
import { ChangeMcpDto } from './dto/mcp.dto';
import type { Request, Response } from 'express';
@ApiTags('mcp')
@ValidateRequest(422, true)
@Controller('api/mcp')
export class McpController {
  constructor(private readonly service: McpService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Post()
  @HttpCode(200)
  async update(@Body() body: ChangeMcpDto, @Req() req: Request, @Res() res: Response) {
    if (body.action === 'server' || body.action === 'sync') return this.service.relay(req, res);
    res.json(await this.service.change(body));
  }
}
