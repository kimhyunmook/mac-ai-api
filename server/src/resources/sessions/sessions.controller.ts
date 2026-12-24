import { ValidateRequest } from '../../common/validate-request';
import { Controller, Body, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SessionsService } from './sessions.service';
import {
  SessionDirectoryDto,
  SessionParamsDto,
  TurnParamsDto,
  SummaryDto,
  BeginTurnDto,
  FinishTurnDto,
} from './dto/sessions.dto';
@ApiTags('sessions')
@ValidateRequest(400)
@Controller('api/sessions')
export class SessionsController {
  constructor(private readonly service: SessionsService) {}

  @Get()
  list(@Query() query: SessionDirectoryDto) {
    return this.service.list(query.dir);
  }

  @Post()
  @HttpCode(200)
  create(@Body() body: SessionDirectoryDto) {
    return this.service.create(body.dir);
  }

  @Get(':session')
  detail(@Param() params: SessionParamsDto) {
    return this.service.detail(params.session);
  }

  @Delete(':session')
  remove(@Param() params: SessionParamsDto) {
    return this.service.remove(params.session);
  }

  @Get(':session/context')
  context(@Param() params: SessionParamsDto) {
    return this.service.context(params.session);
  }

  @Post(':session/summary')
  @HttpCode(200)
  summary(@Param() params: SessionParamsDto, @Body() body: SummaryDto) {
    return this.service.summary(params.session, body);
  }

  @Post(':session/turns')
  @HttpCode(200)
  begin(@Param() params: SessionParamsDto, @Body() body: BeginTurnDto) {
    return this.service.begin(params.session, body);
  }

  @Post(':session/turns/:turn/cancel')
  @HttpCode(200)
  cancel(@Param() params: TurnParamsDto) {
    return this.service.cancel(params);
  }

  @Put(':session/turns/:turn')
  finish(@Param() params: TurnParamsDto, @Body() body: FinishTurnDto) {
    return this.service.finish(params, body);
  }
}
