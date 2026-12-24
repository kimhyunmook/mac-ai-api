import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import {
  TargetDto,
  CreateTableDto,
  RenameTableDto,
  DropTableDto,
  InsertRecordDto,
  UpdateRecordDto,
  DeleteRecordDto,
} from './dto/database-explorer.dto';
import { HttpException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { check } from '../../common/check';
import { mutable, valid, types } from './database-explorer.policy';
import tables from './tables.sql';
import columns from './columns.sql';
interface Column {
  name: string;
  data_type: string;
  generated: boolean;
  key_position: number;
  required: boolean;
  has_default: boolean;
}
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const editable = (c: Column) => !c.generated && [...types, 'timestamp with time zone'].includes(c.data_type);
const integer = (c: Column) => ['bigint', 'smallint', 'integer'].includes(c?.data_type);
function ordering(cols: Column[], keys: Column[]) {
  const time = [
    'created_at',
    'created_on',
    'inserted_at',
    'installed_on',
    'created',
    'updated_at',
    'timestamp',
    'started_at',
    'last_synced_at',
    'finished_at',
  ].find((n) => cols.some((c) => c.name === n && /^(timestamp|date)/.test(c.data_type)));
  const names = time
    ? [time]
    : cols.some((c) => c.name === 'id' && integer(c))
      ? ['id']
      : keys.some(integer)
        ? []
        : ['xmin'];
  for (const k of keys) if (!names.includes(k.name)) names.push(k.name);
  if (!keys.length) names.push('tableoid', 'ctid');
  return names;
}

@Injectable()
export class DatabaseExplorerRepository {
  constructor(private readonly db: DatabaseService) {}

  browse(owner: number, table: string | undefined, page: number, key?: string[]) {
    return this.db.transaction(async (c) => {
      await c.query("SET LOCAL statement_timeout='5s'");
      const rows = (await c.query(tables + ' ORDER BY c.oid DESC')).rows;
      const list = rows.map((r) => ({
        id: r.schema_name + '.' + r.table_name,
        schema: r.schema_name,
        name: r.table_name,
        dropId: mutable(r) ? r.relation_id : null,
      }));
      const selected = list.find((t) => t.id === (table ?? 'mac_ai.chat_sessions'));
      if (!selected) return { tables: list, data: null };
      const cols = (await c.query<Column>(columns, [rows[list.indexOf(selected)].relation_id])).rows;
      const keys = cols.filter((x) => x.key_position).sort((a, b) => a.key_position - b.key_position);
      const fields = keys.length
        ? keys.map((k) => quote(k.name) + '::text')
        : ['tableoid::text', 'ctid::text', 'xmin::text'];
      if (key && fields.length !== key.length) return { tables: list, data: null };
      const orderBy = ordering(cols, keys);
      const order = orderBy.map(
        (n) => (n === 'xmin' ? 'src.xmin::text::bigint' : 'src.' + quote(n)) + ' DESC NULLS LAST',
      );
      const projection = cols.map((x) => 'left(' + quote(x.name) + '::text,4097)');
      const source = quote(selected.schema) + '.' + quote(selected.name);
      const values: (string | number)[] = key ? [...key] : [(page - 1) * 25];
      const parameter = '$' + (values.length + 1);
      const scope = new Map([
        ['chat_sessions', 'src.owner_id=' + parameter],
        [
          'chat_turns',
          'src.session_id IN (SELECT id FROM mac_ai.chat_sessions WHERE owner_id=' + parameter + ')',
        ],
        ...['chat_messages', 'chat_embeddings'].map(
          (name) =>
            [
              name,
              'src.turn_id IN (SELECT t.id FROM mac_ai.chat_turns t JOIN mac_ai.chat_sessions s ON s.id=t.session_id WHERE s.owner_id=' +
                parameter +
                ')',
            ] as const,
        ),
      ]).get(selected.name);
      if (scope) values.push(owner);
      const suffix = key
        ? ' WHERE ' +
          (scope ? scope + ' AND ' : '') +
          fields.map((f, i) => f + ' COLLATE "C" = $' + (i + 1)).join(' AND ') +
          ' LIMIT 1'
        : (scope ? ' WHERE ' + scope : '') + ' ORDER BY ' + order.join(',') + ' LIMIT 26 OFFSET $1';
      const result = (
        await c.query(
          `SELECT ARRAY[${projection}]::text[] AS cells, ARRAY[${fields}] AS record_key, ARRAY[ctid::text,xmin::text] AS revision FROM ${source} AS src${suffix}`,
          values,
        )
      ).rows;
      const data = result.slice(0, 25);
      return {
        tables: list,
        data: {
          id: selected.id,
          columns: cols.map((x) => ({
            name: x.name,
            type: x.data_type,
            primary: !!x.key_position,
            editable: editable(x),
            required: x.required,
            hasDefault: x.has_default,
          })),
          rows: data.map((r) => r.cells),
          orderBy,
          revisions: selected.dropId ? data.map((r) => r.revision) : null,
          rowKeys: data.map((r) => r.record_key),
          page,
          pageSize: 25,
          hasMore: result.length > 25 && page < 85000000,
          valueLimit: 4096,
        },
      };
    }, true);
  }

  private async mutate(name: string, operation: (c: PoolClient, target: string) => Promise<void>) {
    try {
      await this.db.transaction(async (c) => {
        await c.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'");
        await operation(c, 'mac_ai.' + quote(name));
      });
    } catch (e) {
      if (e instanceof HttpException) throw e;
      const code = e instanceof Error && 'code' in e ? String(e.code) : '';
      check(false, code.startsWith('22') ? 422 : 409, 'Database change rejected');
    }
  }
  private async lock(c: PoolClient, target: string, b: TargetDto, table: boolean) {
    await c.query('LOCK TABLE ONLY ' + target + ' IN ' + (table ? 'ACCESS' : 'ROW') + ' EXCLUSIVE MODE');
    const row = (await c.query(tables + ' AND c.oid=$1', [b.relation_id])).rows[0];
    check(mutable(row) && row.table_name === b.name, 409);
  }

  async create(b: CreateTableDto) {
    await this.mutate(b.name, async (c, target) => {
      const defs = b.auto_id ? ['id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY'] : [];
      for (const col of b.columns) {
        check(valid(col.name) && types.includes(col.type));
        defs.push(quote(col.name) + ' ' + col.type + (col.required ? ' NOT NULL' : ''));
      }
      await c.query('CREATE TABLE ' + target + ' (' + defs.join(',') + ')');
    });
    return { id: 'mac_ai.' + b.name };
  }

  async alter(b: RenameTableDto | DropTableDto) {
    await this.mutate(b.name, async (c, target) => {
      await this.lock(c, target, b, true);
      if ('new_name' in b) await c.query('ALTER TABLE ' + target + ' RENAME TO ' + quote(b.new_name));
      else await c.query('DROP TABLE ' + target + ' RESTRICT');
    });
    return { id: 'mac_ai.' + ('new_name' in b ? b.new_name : b.name) };
  }

  async write(b: InsertRecordDto | UpdateRecordDto | DeleteRecordDto) {
    await this.mutate(b.name, async (c, target) => {
      await this.lock(c, target, b, false);
      const cols = (await c.query<Column>(columns, [b.relation_id])).rows;
      const params: (string | null)[] = [],
        fields: string[] = [],
        casts: string[] = [];
      if ('values' in b) {
        for (const [name, value] of Object.entries(b.values)) {
          const col = cols.find((x) => x.name === name);
          check(col && editable(col));
          params.push(value);
          fields.push(quote(name));
          casts.push('$' + params.length + '::text::' + col.data_type);
        }
      }
      let statement: string;
      if (!('revision' in b)) {
        statement =
          'INSERT INTO ' +
          target +
          (fields.length ? ' (' + fields + ') VALUES (' + casts + ')' : ' DEFAULT VALUES');
      } else {
        const drop = !('values' in b);
        statement = drop
          ? 'DELETE FROM ONLY ' + target
          : 'UPDATE ONLY ' + target + ' SET ' + fields.map((f, i) => f + '=' + casts[i]).join(',');
        statement += ` WHERE ctid=$${params.length + 1}::text::tid AND xmin::text=$${params.length + 2}`;
        params.push(...b.revision);
      }
      check((await c.query(statement, params)).rowCount === 1, 409);
    });
    return { id: 'mac_ai.' + b.name };
  }
}
