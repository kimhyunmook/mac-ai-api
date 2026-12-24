import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import sql from './queries.json';
@Injectable()
export class McpRepository {
  constructor(private readonly db: DatabaseService) {}
  async catalog() {
    const [servers, tools, events] = await Promise.all(
      [sql.servers, sql.tools, sql.events].map(async (q) => (await this.db.pool.query(q)).rows),
    );
    return { servers, tools, events };
  }
  tool(name: string) {
    return this.db.orm.tools.findFirst({ where: { name, mcp_server_id: { not: null } } });
  }
  enable(name: string, enabled: boolean) {
    return this.db.orm.tools.update({ where: { name }, data: { enabled } });
  }

  async assign(skill_name: string, tool_name: string, enabled: boolean) {
    const where = { skill_name, tool_name };
    if (enabled) await this.db.orm.skill_tools.createMany({ data: [where], skipDuplicates: true });
    else await this.db.orm.skill_tools.deleteMany({ where });
  }
}
