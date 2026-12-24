import {
  Controller,
  Get,
  Inject,
  Param,
  Query,
  Post,
  Body,
  Req,
  Res,
  HttpCode,
  Put,
  Delete,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Data, check, id } from './data';
import { Engine } from './engine';
import sql from './queries.json';
const recent = { orderBy: { created_at: 'desc' as const }, take: 100 };
const omit = { owner_started: true, owner_pid: true };
@Controller('api')
export class Catalog {
  constructor(
    @Inject(Data) private db: Data,
    @Inject(Engine) private engine: Engine,
  ) {}
  @Get('model-settings/active') async active() {
    return { active: (await this.engine.call('state')).active };
  }
  @Get('skills') async skills() {
    return {
      configured: true,
      skills: await this.db.orm.skills.findMany({
        select: { name: true, description: true },
        where: { enabled: true },
        take: 100,
        orderBy: { name: 'asc' },
      }),
    };
  }
  @Get('datasets') async datasets() {
    return { datasets: (await this.db.pool.query(sql.datasets)).rows };
  }
  @Get('training/jobs') async jobs() {
    return { jobs: await this.db.orm.training_jobs.findMany({ ...recent, omit }) };
  }
  @Get('training/jobs/:identifier') async job(@Param('identifier') id: string) {
    const row = await this.db.orm.training_jobs.findUnique({ where: { id }, omit });
    check(row, 404);
    return row;
  }
  @Get('trained-models') async models() {
    return { models: await this.db.orm.trained_model_versions.findMany(recent) };
  }
  @Get('huggingface/jobs') async imports(@Query() q: any) {
    const limit = Number(q.limit ?? 50),
      skip = Number(q.offset ?? 0);
    check(
      Number.isInteger(limit) &&
        limit >= 1 &&
        limit <= 50 &&
        Number.isInteger(skip) &&
        skip >= 0 &&
        skip <= 2147483647,
    );
    const rows = await this.db.orm.hf_import_jobs.findMany({
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      skip,
      omit,
    });
    return { jobs: rows.slice(0, limit), has_more: rows.length > limit };
  }
  @Get('mcp') async mcp() {
    const [servers, tools, events] = await Promise.all(
      [sql.servers, sql.tools, sql.events].map(async (q) => (await this.db.pool.query(q)).rows),
    );
    return { servers, tools, events, skills: (await this.skills()).skills };
  }
  @Post('mcp') @HttpCode(200) async update(@Req() req: Request, @Res() res: Response) {
    const { action, name, enabled, skill } = req.body ?? {};
    if (['server', 'sync'].includes(action)) return this.engine.relay(req, res);
    check(
      ['tool', 'skill'].includes(action) &&
        typeof enabled === 'boolean' &&
        typeof name === 'string' &&
        name.length <= 64 &&
        Object.keys(req.body).every((k) => ['action', 'name', 'enabled', 'skill'].includes(k)),
    );
    const db = this.db.orm;
    const row = await db.tools.findFirst({ where: { name, mcp_server_id: { not: null } } });
    check(row, 404);
    check(!enabled || (row.available && row.policy !== 'catalog'), 409);
    if (action === 'tool') await db.tools.update({ where: { name }, data: { enabled } });
    else {
      check(
        typeof skill === 'string' && (await db.skills.count({ where: { name: skill, enabled: true } })),
        404,
      );
      const where = { skill_name: skill, tool_name: name };
      if (enabled) await db.skill_tools.createMany({ data: [where], skipDuplicates: true });
      else await db.skill_tools.deleteMany({ where });
    }
    res.json({ ok: true });
  }
  @Get('admin/knowledge') async knowledge(@Query('id') key?: string) {
    if (key !== undefined) {
      const row = (await this.db.pool.query(sql.document, [id(key)])).rows[0];
      check(row, 404);
      return row;
    }
    const { model, key: modelKey, enabled, error } = await this.engine.call('state');
    return { documents: (await this.db.pool.query(sql.documents, [modelKey])).rows, model, enabled, error };
  }
  @Post('admin/knowledge') create(@Body() b: any) {
    return this.save('POST', b);
  }
  @Put('admin/knowledge') edit(@Body() b: any) {
    return this.save('PUT', b);
  }
  @Delete('admin/knowledge') remove(@Body() b: any) {
    return this.save('DELETE', b);
  }
  async save(method: string, b: any) {
    const { title, content, filename, enabled, revision } = b ?? {};
    if (method !== 'DELETE')
      check(
        typeof title === 'string' &&
          title.trim() &&
          title.trim().length <= 160 &&
          !title.includes('\0') &&
          typeof content === 'string' &&
          content.trim() &&
          !content.includes('\0') &&
          Buffer.byteLength(content) <= 262144 &&
          typeof enabled === 'boolean' &&
          (filename == null ||
            (typeof filename === 'string' && filename.length <= 255 && !/[\/\0]/.test(filename))),
      );
    const saved = await this.db.orm.$transaction(async (tx) => {
      const data = { title: title?.trim(), content, filename: filename ?? null, enabled };
      if (method === 'POST') return (await tx.knowledge_documents.create({ data })).id;
      check(Number.isSafeInteger(revision) && revision > 0, 400);
      const where = { id: id(b.id), revision: BigInt(revision) };
      if (method === 'DELETE') check((await tx.knowledge_documents.deleteMany({ where })).count, 409);
      else {
        check(
          (
            await tx.knowledge_documents.updateMany({
              where,
              data: { ...data, revision: { increment: 1 }, updated_at: new Date() },
            })
          ).count,
          409,
        );
        await tx.knowledge_embeddings.deleteMany({ where: { document_id: where.id } });
      }
      return where.id;
    });
    this.engine.index();
    return { id: saved };
  }
}
