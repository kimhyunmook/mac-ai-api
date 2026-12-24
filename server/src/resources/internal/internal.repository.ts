import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { check } from '../../common/check';
import operations from './operations.json';
@Injectable()
export class InternalRepository {
  constructor(private readonly db: DatabaseService) {}
  private leases = new Map<string, { client: PoolClient; timer: NodeJS.Timeout }>();

  async begin() {
    check(this.leases.size < 5, 503);
    const client = await this.db.pool.connect(),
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

  async end(key: 'commit' | 'rollback', token?: string) {
    check(token, 409);
    const lease = this.leases.get(token);
    check(lease);
    clearTimeout(lease.timer);
    this.leases.delete(token);
    try {
      await lease.client.query(key);
      lease.client.release();
    } catch (e) {
      lease.client.release(true);
      throw e;
    }
    return null;
  }

  async run(key: keyof typeof operations, args: unknown[], token?: string): Promise<unknown> {
    const lease = token ? this.leases.get(token) : undefined;
    check(!token || lease, 409);
    const [method, query] = operations[key];
    if (method === 'executemany')
      return this.db.transaction(async (c) => {
        const rows = args[0];
        check(Array.isArray(rows));
        for (const values of rows) {
          check(Array.isArray(values));
          await c.query(query, values);
        }
        return null;
      });

    const { rows, command, rowCount } = await (lease?.client ?? this.db.pool).query(query, args);
    if (method === 'execute') return command + ' ' + rowCount;
    if (method === 'fetchval') return rows.length ? Object.values(rows[0])[0] : null;
    return method === 'fetchrow' ? (rows[0] ?? null) : rows;
  }

  async onModuleDestroy() {
    for (const { timer, client } of this.leases.values()) {
      clearTimeout(timer);
      client.release(true);
    }
  }
}
