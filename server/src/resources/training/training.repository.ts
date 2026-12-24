import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import sql from './queries.json';
const recent = { orderBy: { created_at: 'desc' as const }, take: 100 };
const omit = { owner_started: true, owner_pid: true } as const;
@Injectable()
export class TrainingRepository {
  constructor(private readonly db: DatabaseService) {}
  async datasets() {
    return (await this.db.pool.query(sql.datasets)).rows;
  }
  jobs() {
    return this.db.orm.training_jobs.findMany({ ...recent, omit });
  }
  job(id: string) {
    return this.db.orm.training_jobs.findUnique({ where: { id }, omit });
  }
  models() {
    return this.db.orm.trained_model_versions.findMany(recent);
  }
  imports(skip: number, take: number) {
    return this.db.orm.hf_import_jobs.findMany({
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take,
      skip,
      omit,
    });
  }
}
