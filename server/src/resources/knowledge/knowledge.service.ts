import { CreateDocumentDto, UpdateDocumentDto, DocumentVersionDto } from './dto/knowledge.dto';
import { Injectable } from '@nestjs/common';
import { KnowledgeRepository } from './knowledge.repository';
import { EngineService } from '../engine/engine.service';
import { check, id } from '../../common/check';

@Injectable()
export class KnowledgeService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly engine: EngineService,
  ) {}
  async read(key?: string) {
    if (key !== undefined) {
      const doc = await this.repository.find(id(key));
      check(doc, 404);
      return doc;
    }
    const { model, key: modelKey, enabled, error } = await this.engine.state();
    return { documents: await this.repository.list(modelKey), model, enabled, error };
  }
  private fields({ title, content, enabled, filename }: CreateDocumentDto) {
    check(Buffer.byteLength(content) <= 262144);
    return { title, content, enabled, filename: filename ?? null };
  }
  private saved(key: bigint) {
    this.engine.index();
    return { id: key };
  }

  async create(body: CreateDocumentDto) {
    return this.saved(await this.repository.create(this.fields(body)));
  }

  async update(body: UpdateDocumentDto) {
    const key = id(body.id);
    check(await this.repository.update(key, BigInt(body.revision), this.fields(body)), 409);
    return this.saved(key);
  }

  async remove(body: DocumentVersionDto) {
    const key = id(body.id);
    check(await this.repository.remove(key, BigInt(body.revision)), 409);
    return this.saved(key);
  }
}
