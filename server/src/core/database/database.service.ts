import { Injectable } from '@nestjs/common';
import { Pool, types, PoolClient } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/client';

types.setTypeParser(20, (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : v));
@Injectable()
export class DatabaseService {
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 12,
    connectionTimeoutMillis: 4000,
    statement_timeout: 12000,
    idle_in_transaction_session_timeout: 20000,
  });
  orm = new PrismaClient({ adapter: new PrismaPg(this.pool, { schema: 'mac_ai' }) });
  async onModuleInit() {
    this.pool.on('error', () => console.error('Database connection lost'));
    await this.pool.query('SELECT embedding_vector FROM mac_ai.knowledge_embeddings LIMIT 0');
    const migrations = await this.pool.query(
      'SELECT migration_name FROM mac_ai._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    for (const name of ['0_legacy', '1_knowledge', '2_vector', '3_owner_login', '4_chat_owner']) {
      if (!migrations.rows.some((row) => row.migration_name === name)) throw Error('Pending migration');
    }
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

  async onModuleDestroy() {
    await this.orm.$disconnect();
    await this.pool.end();
  }
}
