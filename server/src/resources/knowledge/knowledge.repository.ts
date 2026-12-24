import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import sql from './queries.json';
import type { Prisma } from '../../../generated/client';
type DocumentFields = Pick<
  Prisma.knowledge_documentsCreateInput,
  'title' | 'content' | 'enabled' | 'filename'
>;
@Injectable()
export class KnowledgeRepository {
  constructor(private readonly db: DatabaseService) {}

  async find(id: bigint) {
    return (await this.db.pool.query(sql.document, [id])).rows[0];
  }

  async list(key: string | null) {
    return (await this.db.pool.query(sql.documents, [key])).rows;
  }

  async create(data: DocumentFields) {
    return (await this.db.orm.knowledge_documents.create({ data })).id;
  }

  async remove(id: bigint, revision: bigint) {
    return (await this.db.orm.knowledge_documents.deleteMany({ where: { id, revision } })).count;
  }
  update(id: bigint, revision: bigint, data: DocumentFields) {
    return this.db.orm.$transaction(async (tx) => {
      const { count } = await tx.knowledge_documents.updateMany({
        where: { id, revision },
        data: { ...data, revision: { increment: 1 }, updated_at: new Date() },
      });
      if (count) await tx.knowledge_embeddings.deleteMany({ where: { document_id: id } });
      return count;
    });
  }
}
