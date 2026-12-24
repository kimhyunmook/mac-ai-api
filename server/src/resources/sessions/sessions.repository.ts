import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { check } from '../../common/check';
import type { Prisma } from '../../../generated/client';
import type { BeginTurnDto, FinishTurnDto } from './dto/sessions.dto';
import sql from './queries.json';
type TurnKey = { session_id: bigint; id: bigint };
const select = { id: true, title: true, dir: true, updated_at: true };
async function lock(tx: Prisma.TransactionClient, sessionId: bigint) {
  const rows = await tx.$queryRaw<
    { dir: string | null }[]
  >`SELECT dir FROM mac_ai.chat_sessions WHERE id=${sessionId} FOR UPDATE`;
  check(rows.length, 404, 'Session not found');
  return rows[0];
}

@Injectable()
export class SessionsRepository {
  constructor(private readonly db: DatabaseService) {}

  list(owner_id: number, dir?: string) {
    return this.db.orm.chat_sessions.findMany({
      select,
      where: { owner_id, dir },
      orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }
  create(owner_id: number, dir: string | null) {
    return this.db.orm.chat_sessions.create({ data: { owner_id, dir }, select });
  }
  history(session: bigint) {
    return this.db.transaction(async (c) => {
      const row = (await c.query(sql.session, [session])).rows[0];
      if (!row) return null;
      const pairs = (await c.query(sql.history, [session, row.summary_through_turn_id ?? 0])).rows;
      return {
        ...row,
        id: String(row.id),
        summary_through_turn_id: row.summary_through_turn_id ? String(row.summary_through_turn_id) : null,
        turns: pairs.map((p) => ({
          id: String(p.id),
          status: p.status,
          messages: [
            { role: 'user', content: p.prompt },
            { role: 'assistant', content: p.reply },
          ],
        })),
      };
    }, true);
  }
  detail(sessionId: bigint) {
    return this.db.orm.$transaction(
      async (tx) => {
        const row = await tx.chat_sessions.findUnique({ where: { id: sessionId } });
        check(row, 404, 'Session not found');
        const turns = await tx.chat_turns.findMany({
          where: { session_id: sessionId },
          orderBy: { id: 'asc' },
          include: { chat_messages: { orderBy: { role: 'desc' } } },
        });
        return {
          ...row,
          owner_id: undefined,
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

  remove(sessionId: bigint) {
    return this.db.orm.$transaction(async (tx) => {
      await lock(tx, sessionId);
      check(
        !(await tx.chat_turns.count({ where: { session_id: sessionId, status: 'pending' } })),
        409,
        'Session has an active response',
      );
      await tx.chat_sessions.delete({ where: { id: sessionId } });
      return { id: sessionId, deleted: true };
    });
  }

  async checkpoint(session: bigint, summary: string, turn: bigint) {
    return (await this.db.pool.query(sql.checkpoint, [session, summary, turn])).rowCount;
  }

  async hasStaleTurn(session_id: bigint, cutoff: Date) {
    return (
      (await this.db.orm.chat_turns.count({
        where: { session_id, status: 'pending', created_at: { lt: cutoff } },
      })) > 0
    );
  }
  begin(
    sessionId: bigint,
    body: BeginTurnDto,
    dir: string | null,
    content: string,
    title: string,
    cutoff: Date | null,
  ) {
    return this.db.orm.$transaction(async (tx) => {
      check((await lock(tx, sessionId)).dir === dir, 409, 'Session belongs to another project');
      if (cutoff)
        await tx.chat_turns.updateMany({
          where: { session_id: sessionId, status: 'pending', created_at: { lt: cutoff } },
          data: { status: 'failed', failure: 'Recording timed out', finished_at: new Date() },
        });
      const first = !(await tx.chat_turns.count({ where: { session_id: sessionId } }));
      await tx.chat_sessions.update({
        where: { id: sessionId },
        data: {
          updated_at: new Date(),
          title: first ? title : undefined,
        },
      });
      const t = await tx.chat_turns.create({
        data: { session_id: sessionId, endpoint: body.endpoint, request_body: body.request_body },
      });
      await tx.chat_messages.create({ data: { turn_id: t.id, role: 'user', content } });
      return { id: t.id };
    });
  }

  async cancel(where: TurnKey) {
    const turns = this.db.orm.chat_turns;
    const { count } = await turns.updateMany({
      where: { ...where, status: 'pending' },
      data: { status: 'cancelled', finished_at: new Date(), failure: '응답 생성을 중지했습니다.' },
    });
    if (!count) {
      const t = await turns.findFirst({ where });
      check(t, 404);
      check(t.status === 'cancelled', 409);
    }
  }

  async finish(where: TurnKey, body: FinishTurnDto) {
    const { assistant, status, http_status, content_type, response_body, failure } = body;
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
            references_read: body.references ?? [],
          },
        });
    });
  }
}
