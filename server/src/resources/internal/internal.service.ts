import { Injectable } from '@nestjs/common';
import { check } from '../../common/check';
import { SessionsService } from '../sessions/sessions.service';
import { InternalRepository } from './internal.repository';
import { OperationDto } from './dto/internal.dto';
import operations from './operations.json';
@Injectable()
export class InternalService {
  constructor(
    private readonly repository: InternalRepository,
    private readonly sessions: SessionsService,
  ) {}
  execute(operation: string, { args, transaction }: OperationDto) {
    if (operation === 'sessions.history') return this.sessions.history(String(args[0]));
    if (operation === 'begin') {
      check(!transaction, 409);
      return this.repository.begin();
    }
    if (operation === 'commit' || operation === 'rollback')
      return this.repository.end(operation, transaction);
    check(Object.hasOwn(operations, operation), 404);
    if (operation === 'datasets.import_jobs.start.hf_import_jobs2') args[5] = JSON.stringify(args[5]);
    return this.repository.run(operation as keyof typeof operations, args, transaction);
  }
}
