import {
  ValidationPipe,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { posix } from 'node:path';
import { Data, check, id } from './data';
import { Engine } from './engine';
import sql from './queries.json';
import { IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Prisma } from '../generated/client';

class CreateSession {
  @ApiPropertyOptional() @IsOptional() @IsString() dir?: string;
}
function folder(dir?: string) {
  if (dir == null) return null;
  check(
    typeof dir === 'string' &&
      dir.startsWith('/') &&
      !dir.includes('\0') &&
      !dir.split('/').includes('..') &&
      Buffer.byteLength(dir) <= 4096,
    400,
  );
  return posix.resolve(dir);
}
const select = { id: true, title: true, dir: true, updated_at: true };
async function lock(tx: Prisma.TransactionClient, s: bigint) {
  const rows = await tx.$queryRaw<
    { dir: string | null }[]
  >`SELECT dir FROM mac_ai.chat_sessions WHERE id=${s} FOR UPDATE`;
  check(rows.length, 404, 'Session not found');
  return rows[0];
}
@Controller('api/sessions')
export class Sessions {
  constructor(
    @Inject(Data) private db: Data,
    @Inject(Engine) private engine: Engine,
  ) {}
  @Get() async list(@Query('dir') dir?: string) {
    return {
      sessions: await this.db.orm.chat_sessions.findMany({
        select,
        where: { dir: folder(dir) ?? undefined },
        orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
        take: 100,
      }),
    };
  }
  @Post() @HttpCode(200) create(
    @Body(new ValidationPipe({ expectedType: CreateSession, transform: true })) b: CreateSession,
  ) {
    return this.db.orm.chat_sessions.create({ data: { dir: folder(b?.dir) }, select });
  }
  @Get(':session') detail(@Param('session') session: string) {
    const s = id(session);
    return this.db.orm.$transaction(
      async (tx) => {
        const row = await tx.chat_sessions.findUnique({ where: { id: s } });
        check(row, 404, 'Session not found');
        const turns = await tx.chat_turns.findMany({
          where: { session_id: s },
          orderBy: { id: 'asc' },
          include: { chat_messages: { orderBy: { role: 'desc' } } },
        });
        return {
          ...row,
          session_memory_version: Number(row.session_memory_version),
          turns: turns.map(({ session_id, chat_messages, ...t }) => ({
            ...t,
            dir: row.dir,
            messages: chat_messages.map(({ content, role, references_read }) => ({
              content,
              role,
              references: references_read,
              dir: row.dir,
            })),
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  @Delete(':session') remove(@Param('session') session: string) {
    const s = id(session);
    return this.db.orm.$transaction(async (tx) => {
      await lock(tx, s);
      check(
        !(await tx.chat_turns.count({ where: { session_id: s, status: 'pending' } })),
        409,
        'Session has an active response',
      );
      await tx.chat_sessions.delete({ where: { id: s } });
      return { id: s, deleted: true };
    });
  }
  @Get(':session/context') async context(@Param('session') s: string) {
    const { dir, context_summary, summary_through_turn_id, session_memory_summary, turns } =
      await this.detail(s);
    return {
      dir,
      context_summary,
      summary_through_turn_id,
      session_memory_summary,
      turns: turns
        .filter((t) => t.status === 'completed')
        .map(({ id, status, messages }) => ({ id, status, messages })),
    };
  }
  @Post(':session/summary') @HttpCode(200) async summary(@Param('session') session: string, @Body() b: any) {
    const turn = id(String(b?.through_turn_id));
    check(typeof b.summary === 'string' && b.summary.trim() && Buffer.byteLength(b.summary) <= 32000, 400);
    check(
      (await this.db.pool.query(sql.checkpoint, [id(session), b.summary.trim(), turn])).rowCount,
      409,
      'Stale checkpoint',
    );
    return { summary_through_turn_id: turn };
  }
  @Post(':session/turns') @HttpCode(200) async begin(@Param('session') session: string, @Body() b: any) {
    const s = id(session),
      messages = b?.request_body?.messages,
      p = Array.isArray(messages) && messages.at(-1);
    check(
      p?.role === 'user' &&
        typeof p.content === 'string' &&
        p.content.trim() &&
        ['/api/chat', '/api/agent/chat'].includes(b.endpoint),
      400,
    );
    const stale = { session_id: s, status: 'pending', created_at: { lt: new Date(Date.now() - 600000) } };
    const expire =
      (await this.db.orm.chat_turns.count({ where: stale })) &&
      !(await this.engine.call('state')).sessions.includes(session);
    return this.db.orm.$transaction(async (tx) => {
      check((await lock(tx, s)).dir === folder(b.dir), 409, 'Session belongs to another project');
      if (expire)
        await tx.chat_turns.updateMany({
          where: stale,
          data: { status: 'failed', failure: 'Recording timed out', finished_at: new Date() },
        });
      const first = !(await tx.chat_turns.count({ where: { session_id: s } }));
      await tx.chat_sessions.update({
        where: { id: s },
        data: {
          updated_at: new Date(),
          title: first ? [...p.content.trim().replace(/\s+/g, ' ')].slice(0, 48).join('') : undefined,
        },
      });
      const t = await tx.chat_turns.create({
        data: { session_id: s, endpoint: b.endpoint, request_body: b.request_body },
      });
      await tx.chat_messages.create({ data: { turn_id: t.id, role: 'user', content: p.content } });
      return { id: t.id };
    });
  }
  @Post(':session/turns/:turn/cancel') @HttpCode(200) async cancel(@Param() p: any) {
    const where = { session_id: id(p.session), id: id(p.turn) };
    const turns = this.db.orm.chat_turns;
    if (
      !(
        await turns.updateMany({
          where: { ...where, status: 'pending' },
          data: { status: 'cancelled', finished_at: new Date(), failure: '응답 생성을 중지했습니다.' },
        })
      ).count
    ) {
      const t = await turns.findFirst({ where });
      check(t, 404);
      check(t.status === 'cancelled', 409);
    }
    await this.engine.call('cancel/' + p.session + '/' + p.turn, 'POST');
    return { id: p.turn, status: 'cancelled' };
  }
  @Put(':session/turns/:turn') async finish(@Param() p: any, @Body() b: any) {
    const where = { session_id: id(p.session), id: id(p.turn) };
    const { assistant, status, http_status, content_type, response_body, failure } = b ?? {};
    check(
      ['completed', 'failed', 'cancelled'].includes(status) &&
        (status !== 'completed' || assistant != null) &&
        (assistant == null || (typeof assistant === 'string' && assistant.trim())) &&
        (http_status == null ||
          (Number.isInteger(http_status) && http_status >= 100 && http_status <= 599)) &&
        [content_type, response_body, failure].every((x) => x == null || typeof x === 'string') &&
        (b.references == null || Array.isArray(b.references)),
      400,
    );
    await this.db.orm.$transaction(async (tx) => {
      const saved = await tx.chat_turns.updateMany({
        where: { ...where, status: 'pending' },
        data: { status, http_status, content_type, response_body, failure, finished_at: new Date() },
      });
      if (!saved.count) {
        check(await tx.chat_turns.count({ where: { ...where, status } }), 409, 'Turn missing or finalized');
        if (status === 'cancelled' && response_body)
          await tx.chat_turns.updateMany({
            where: { ...where, status, response_body: null },
            data: { response_body, content_type },
          });
      } else if (status !== 'cancelled' && assistant)
        await tx.chat_messages.create({
          data: {
            turn_id: where.id,
            role: 'assistant',
            content: assistant,
            references_read: b.references ?? [],
          },
        });
    });
    if (status === 'completed') this.engine.index();
    return { id: p.turn };
  }
}
