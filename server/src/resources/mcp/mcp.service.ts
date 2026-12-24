import { Injectable } from '@nestjs/common';
import { McpRepository } from './mcp.repository';
import { EngineService } from '../engine/engine.service';
import { SkillsService } from '../skills/skills.service';
import { ChangeMcpDto } from './dto/mcp.dto';
import type { Request, Response } from 'express';
import { check } from '../../common/check';
@Injectable()
export class McpService {
  constructor(
    private readonly repository: McpRepository,
    private readonly engine: EngineService,
    private readonly skills: SkillsService,
  ) {}
  async list() {
    const [catalog, { skills }] = await Promise.all([this.repository.catalog(), this.skills.list()]);
    return { ...catalog, skills };
  }
  relay(req: Request, res: Response) {
    return this.engine.relay(req, res);
  }

  async change({ name, action, enabled, skill }: ChangeMcpDto) {
    check(typeof enabled === 'boolean');
    const tool = await this.repository.tool(name);
    check(tool, 404);
    check(!enabled || (tool.available && tool.policy !== 'catalog'), 409);
    if (action === 'tool') await this.repository.enable(name, enabled);
    else {
      check(action === 'skill' && skill && (await this.skills.exists(skill)), 404);
      await this.repository.assign(skill, name, enabled);
    }
    return { ok: true };
  }
}
