import {
  BrowseDto,
  CreateTableDto,
  RenameTableDto,
  DropTableDto,
  InsertRecordDto,
  UpdateRecordDto,
  DeleteRecordDto,
} from './dto/database-explorer.dto';
import { Injectable } from '@nestjs/common';
import { DatabaseExplorerRepository } from './database-explorer.repository';
import { valid, protectedNames } from './database-explorer.policy';
import { check } from '../../common/check';
@Injectable()
export class DatabaseExplorerService {
  constructor(private readonly repository: DatabaseExplorerRepository) {}
  browse(owner: number, q: BrowseDto) {
    let key: string[] | undefined;
    if (q.record !== undefined) {
      check(q.table && typeof q.record === 'string' && q.record.length <= 8192);
      try {
        key = JSON.parse(q.record);
      } catch {
        check(false);
      }
      check(Array.isArray(key) && key.length && key.every((k) => typeof k === 'string' && !k.includes('\0')));
    }

    return this.repository.browse(owner, q.table, q.table ? q.page : 1, key);
  }
  private protect(name: string) {
    check(valid(name));
    check(!protectedNames.has(name), 403, 'Protected table');
  }
  create(body: CreateTableDto) {
    this.protect(body.name);
    const names = new Set(body.auto_id ? ['id'] : []);
    for (const col of body.columns) {
      check(valid(col.name) && !names.has(col.name));
      names.add(col.name);
    }
    check(names.size);
    return this.repository.create(body);
  }
  rename(body: RenameTableDto) {
    this.protect(body.name);
    check(valid(body.new_name) && !protectedNames.has(body.new_name));
    return this.repository.alter(body);
  }
  drop(body: DropTableDto) {
    this.protect(body.name);
    check(body.confirmation === 'mac_ai.' + body.name);
    return this.repository.alter(body);
  }
  write(body: InsertRecordDto | DeleteRecordDto | UpdateRecordDto) {
    this.protect(body.name);
    if ('values' in body) {
      const values = Object.values(body.values);
      check(values.length <= 128 && (!('revision' in body) || values.length > 0));
      check(values.every((v) => v === null || (typeof v === 'string' && !v.includes('\0'))));
    }
    return this.repository.write(body);
  }
}
