import { loadBuiltinSkills } from './builtin-skills';
import { Injectable } from '@nestjs/common';
import { SkillsRepository } from './skills.repository';
@Injectable()
export class SkillsService {
  constructor(private readonly repository: SkillsRepository) {}
  async onModuleInit() {
    await this.repository.seed(loadBuiltinSkills());
  }
  async list() {
    return { configured: true, skills: await this.repository.enabled() };
  }
  exists(name: string) {
    return this.repository.exists(name);
  }
}
