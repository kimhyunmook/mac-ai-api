import { Controller, Inject, Injectable, Post, Body, Param, HttpCode, HttpException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Pool, types, PoolClient } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/client';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import operations from './operations.json';
import sql from './queries.json';

export function check(ok: unknown, status = 422, message = 'Invalid fields'): asserts ok {
  if (!ok) throw new HttpException(message, status);
}
export function id(value: unknown) {
  check(
    typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) < 2n ** 63n,
    400,
    'Invalid identifier',
  );
  return BigInt(value);
}
types.setTypeParser(20, (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : v));
@Injectable()
export class Data {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 12,
    connectionTimeoutMillis: 4000,
    statement_timeout: 12000,
    idle_in_transaction_session_timeout: 20000,
  });
  orm = new PrismaClient({ adapter: new PrismaPg(this.pool, { schema: 'mac_ai' }) });
  private leases = new Map<string, { client: PoolClient; timer: NodeJS.Timeout }>();
  async onModuleInit() {
    this.pool.on('error', () => console.error('Database connection lost'));
    await this.pool.query('SELECT embedding_vector FROM mac_ai.knowledge_embeddings LIMIT 0');
    const migrations = await this.pool.query(
      'SELECT migration_name FROM mac_ai._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    for (const name of ['0_legacy', '1_knowledge', '2_vector']) {
      if (!migrations.rows.some((row) => row.migration_name === name)) throw Error('Pending migration');
    }
    const root = process.env.MAC_AI_ENGINE
      ? join(dirname(process.env.MAC_AI_ENGINE), '_internal', 'skills')
      : join(__dirname, '../../skills');
    await this.orm.$transaction(async (db) => {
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
      for (const name of ['rust-code-review', 'gui-ui-design']) {
        const folder = join(root, name);
        const [meta, ...body] = readFileSync(join(folder, 'SKILL.md'), 'utf8').split('\n---\n');
        await db.skills.createMany({
          data: [
            {
              name,
              description: meta.match(/^description: (.+)$/m)![1],
              instructions: body.join('\n---\n').trim(),
            },
          ],
          skipDuplicates: true,
        });
        for (const file of readdirSync(join(folder, 'references')).filter((f) => f.endsWith('.md'))) {
          await db.skill_resources.createMany({
            data: [
              {
                skill_name: name,
                path: 'references/' + file,
                content: readFileSync(join(folder, 'references', file), 'utf8'),
              },
            ],
            skipDuplicates: true,
          });
        }
        await db.skill_tools.createMany({ data: [{ tool_name, skill_name: name }], skipDuplicates: true });
      }
    });
  }
  async transaction<T>(fn: (c: PoolClient) => Promise<T>, read = false) {
    const c = await this.pool.connect();
    try {
      await c.query(read ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async run(key: string, args: any[], token?: string): Promise<unknown> {
    if (key === 'begin') {
      check(!token && this.leases.size < 5, 503);
      const client = await this.pool.connect(),
        name = randomUUID();
      try {
        await client.query('BEGIN');
      } catch (e) {
        client.release(true);
        throw e;
      }
      const timer = setTimeout(() => {
        this.leases.delete(name);
        client.release(true);
      }, 15000);
      this.leases.set(name, { client, timer });
      return name;
    }
    const lease = token ? this.leases.get(token) : undefined;
    check(!token || lease, 409);
    if (key === 'commit' || key === 'rollback') {
      check(lease);
      clearTimeout(lease.timer);
      this.leases.delete(token!);
      try {
        await lease.client.query(key);
        lease.client.release();
      } catch (e) {
        lease.client.release(true);
        throw e;
      }
      return null;
    }
    if (key === 'sessions.history')
      return this.transaction(async (c) => {
        const row = (await c.query(sql.session, args)).rows[0];
        if (!row) return null;
        const pairs = (await c.query(sql.history, [args[0], row.summary_through_turn_id ?? 0])).rows;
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
    check(Object.hasOwn(operations, key), 404);
    const [method, query] = operations[key as keyof typeof operations];
    if (method === 'executemany')
      return this.transaction(async (c) => {
        for (const values of args[0]) await c.query(query, values);
        return null;
      });
    if (key === 'datasets.import_jobs.start.hf_import_jobs2') args[5] = JSON.stringify(args[5]);
    const { rows, command, rowCount } = await (lease?.client ?? this.pool).query(query, args);
    if (method === 'execute') return command + ' ' + rowCount;
    if (method === 'fetchval') return rows.length ? Object.values(rows[0])[0] : null;
    return method === 'fetchrow' ? (rows[0] ?? null) : rows;
  }
  async onModuleDestroy() {
    for (const { timer, client } of this.leases.values()) {
      clearTimeout(timer);
      client.release(true);
    }
    await this.orm.$disconnect();
    await this.pool.end();
  }
}
@ApiExcludeController()
@Controller('internal/data')
export class Internal {
  constructor(@Inject(Data) private db: Data) {}
  @Post(':op')
  @HttpCode(200)
  async call(@Param('op') op: string, @Body() b: any) {
    check(Array.isArray(b?.args));
    return { value: await this.db.run(op, b.args, b.transaction) };
  }
}
