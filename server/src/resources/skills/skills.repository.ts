import type { BuiltinSkill } from './builtin-skills';
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';

@Injectable()
export class SkillsRepository {
  constructor(private readonly db: DatabaseService) {}
  enabled() {
    return this.db.orm.skills.findMany({
      select: { name: true, description: true },
      where: { enabled: true },
      take: 100,
      orderBy: { name: 'asc' },
    });
  }
  exists(name: string) {
    return this.db.orm.skills.count({ where: { name, enabled: true } });
  }

  async seed(skills: BuiltinSkill[]) {
    await this.db.orm.$transaction(async (db) => {
      const tool_name = 'read_skill_reference';
      await db.tools.createMany({
        data: [
          {
            name: tool_name,
            description: 'Read a Markdown reference in the selected skill',
            input_schema: {
              type: 'object',
              properties: { path: { type: 'string' } },
              required: ['path'],
              additionalProperties: false,
            },
          },
        ],
        skipDuplicates: true,
      });

      for (const { references, ...skill } of skills) {
        await db.skills.createMany({ data: [skill], skipDuplicates: true });
        await db.skill_resources.createMany({ data: references, skipDuplicates: true });
        await db.skill_tools.createMany({
          data: [{ tool_name, skill_name: skill.name }],
          skipDuplicates: true,
        });
      }
    });
  }
}
