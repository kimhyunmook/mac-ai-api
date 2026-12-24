import { Injectable } from '@nestjs/common';
import { TrainingRepository } from './training.repository';
import { ImportJobsQueryDto } from './dto/training.dto';
import { check } from '../../common/check';
@Injectable()
export class TrainingService {
  constructor(private readonly repository: TrainingRepository) {}
  async datasets() {
    return { datasets: await this.repository.datasets() };
  }

  async jobs() {
    return { jobs: await this.repository.jobs() };
  }

  async job(id: string) {
    const job = await this.repository.job(id);
    check(job, 404);
    return job;
  }

  async models() {
    return { models: await this.repository.models() };
  }

  async imports({ offset, limit }: ImportJobsQueryDto) {
    const rows = await this.repository.imports(offset, limit + 1);
    return { jobs: rows.slice(0, limit), has_more: rows.length > limit };
  }
}
