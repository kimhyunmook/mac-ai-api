import { Injectable } from '@nestjs/common';
import { posix } from 'node:path';
import { EngineService } from '../engine/engine.service';
import { check, id } from '../../common/check';
import { SessionsRepository } from './sessions.repository';
import { TurnParamsDto, SummaryDto, BeginTurnDto, FinishTurnDto } from './dto/sessions.dto';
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

@Injectable()
export class SessionsService {
  constructor(
    private readonly repository: SessionsRepository,
    private readonly engine: EngineService,
  ) {}
  async list(owner_id: number, dir?: string) {
    return { sessions: await this.repository.list(owner_id, folder(dir) ?? undefined) };
  }
  create(owner_id: number, dir?: string) {
    return this.repository.create(owner_id, folder(dir));
  }
  detail(session: string) {
    return this.repository.detail(id(session));
  }
  history(session: string) {
    return this.repository.history(id(session));
  }
  remove(session: string) {
    return this.repository.remove(id(session));
  }

  async context(sessionId: string) {
    const { dir, context_summary, summary_through_turn_id, session_memory_summary, turns } =
      await this.detail(sessionId);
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

  async summary(session: string, body: SummaryDto) {
    const turn = id(body.through_turn_id);
    check(Buffer.byteLength(body.summary) <= 32000, 400);
    check(await this.repository.checkpoint(id(session), body.summary.trim(), turn), 409, 'Stale checkpoint');
    return { summary_through_turn_id: turn };
  }

  async begin(session: string, body: BeginTurnDto) {
    const sessionId = id(session),
      messages = body.request_body.messages;
    const prompt = Array.isArray(messages) ? messages.at(-1) : undefined;
    check(prompt?.role === 'user' && typeof prompt.content === 'string' && prompt.content.trim(), 400);
    const cutoff = new Date(Date.now() - 600000);
    const expire =
      (await this.repository.hasStaleTurn(sessionId, cutoff)) &&
      !(await this.engine.state()).sessions.includes(session);
    const title = [...prompt.content.trim().replace(/\s+/g, ' ')].slice(0, 48).join('');
    return this.repository.begin(
      sessionId,
      body,
      folder(body.dir),
      prompt.content,
      title,
      expire ? cutoff : null,
    );
  }

  async cancel(params: TurnParamsDto) {
    await this.repository.cancel({ session_id: id(params.session), id: id(params.turn) });
    await this.engine.cancel(params.session, params.turn);
    return { id: params.turn };
  }

  async finish(params: TurnParamsDto, body: FinishTurnDto) {
    check(body.status !== 'completed' || body.assistant != null, 400);
    await this.repository.finish({ session_id: id(params.session), id: id(params.turn) }, body);
    if (body.status === 'completed') this.engine.index();
    return { id: params.turn };
  }
}
