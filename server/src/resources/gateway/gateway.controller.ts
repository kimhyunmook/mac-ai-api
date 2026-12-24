import { All, Controller, Get, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { EngineService } from '../engine/engine.service';
@ApiTags('engine')
@Controller()
export class GatewayController {
  constructor(private readonly engine: EngineService) {}
  @Get('api/model-settings/active')
  async active() {
    return { active: (await this.engine.state()).active };
  }

  @ApiExcludeEndpoint()
  @All('*path')
  proxy(@Req() req: Request, @Res() res: Response) {
    this.engine.relay(req, res);
  }
}
