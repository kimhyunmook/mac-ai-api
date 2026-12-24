import {
  Controller,
  Get,
  Post,
  Delete,
  Patch,
  Inject,
  Query,
  Body,
  Req,
  HttpException,
} from '@nestjs/common';
import { Request } from 'express';
import { Data, check } from './data';
import tables from './tables.sql';
import columns from './columns.sql';
import { Prisma } from '../generated/client';
const protectedNames = new Set<string>([
  ...Object.values(Prisma.ModelName),
  '_sqlx_migrations',
  '_prisma_migrations',
]);
const types = ['text', 'integer', 'bigint', 'numeric', 'boolean', 'date', 'timestamptz', 'jsonb', 'uuid'];
const valid = (n: string) =>
  typeof n === 'string' && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n) && Buffer.byteLength(n) <= 63;
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const editable = (c: any) => !c.generated && [...types, 'timestamp with time zone'].includes(c.data_type);
const mutable = (r: any) =>
  r?.schema_name === 'mac_ai' && r.ordinary && valid(r.table_name) && !protectedNames.has(r.table_name);
const integer = (c: any) => ['bigint', 'smallint', 'integer'].includes(c?.data_type);
function ordering(cols: any[], keys: any[]) {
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
@Controller('api/admin/database')
export class Admin {
  constructor(@Inject(Data) private db: Data) {}
  @Get() browse(@Query() q: any) {
    const page = q.table ? Number(q.page ?? 1) : 1;
    check(Number.isInteger(page) && page > 0 && page <= 85000000);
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
    return this.db.transaction(async (c) => {
      await c.query("SET LOCAL statement_timeout='5s'");
      const rows = (await c.query(tables + ' ORDER BY c.oid DESC')).rows;
      const list = rows.map((r) => ({
        id: r.schema_name + '.' + r.table_name,
        schema: r.schema_name,
        name: r.table_name,
        dropId: mutable(r) ? r.relation_id : null,
      }));
      const selected = list.find((t) => t.id === (q.table ?? 'mac_ai.chat_sessions'));
      if (!selected) return { tables: list, data: null };
      const cols = (await c.query(columns, [rows[list.indexOf(selected)].relation_id])).rows;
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
      const suffix = key
        ? ' WHERE ' + fields.map((f, i) => f + ' COLLATE "C" = $' + (i + 1)).join(' AND ') + ' LIMIT 1'
        : ' ORDER BY ' + order.join(',') + ' LIMIT 26 OFFSET $1';
      const result = (
        await c.query(
          `SELECT ARRAY[${projection}]::text[] AS cells, ARRAY[${fields}] AS record_key, ARRAY[ctid::text,xmin::text] AS revision FROM ${source} AS src${suffix}`,
          (key ?? [(page - 1) * 25]) as any[],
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
  @Post(['tables', 'records']) create(@Req() req: Request, @Body() b: any) {
    return this.change(req, b);
  }
  @Delete(['tables', 'records']) remove(@Req() req: Request, @Body() b: any) {
    return this.change(req, b);
  }
  @Patch(['tables', 'records']) patch(@Req() req: Request, @Body() b: any) {
    return this.change(req, b);
  }
  async change(req: Request, b: any) {
    check(valid(b?.name));
    check(!protectedNames.has(b.name), 403, 'Protected table');
    const target = 'mac_ai.' + quote(b.name),
      id = 'mac_ai.' + b.name;
    const table = req.path.endsWith('/tables'),
      insert = req.method === 'POST',
      drop = req.method === 'DELETE';
    try {
      return await this.db.transaction(async (c) => {
        await c.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'");
        if (table && insert) {
          check(
            Array.isArray(b.columns) &&
              b.columns.length <= 64 &&
              (b.auto_id === undefined || typeof b.auto_id === 'boolean'),
          );
          const defs = b.auto_id === false ? [] : ['id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY'];
          const names = new Set(defs.length ? ['id'] : []);
          for (const col of b.columns) {
            check(
              valid(col?.name) &&
                !names.has(col.name) &&
                types.includes(col.type) &&
                (col.required === undefined || typeof col.required === 'boolean'),
            );
            names.add(col.name);
            defs.push(quote(col.name) + ' ' + col.type + (col.required ? ' NOT NULL' : ''));
          }
          check(defs.length);
          await c.query('CREATE TABLE ' + target + ' (' + defs.join(',') + ')');
          return { id };
        }
        check(Number.isInteger(b.relation_id) && b.relation_id > 0 && b.relation_id <= 4294967295);
        if (table && drop) check(b.confirmation === id);
        await c.query('LOCK TABLE ONLY ' + target + ' IN ' + (table ? 'ACCESS' : 'ROW') + ' EXCLUSIVE MODE');
        const row = (await c.query(tables + ' AND c.oid=$1', [b.relation_id])).rows[0];
        check(mutable(row) && row.table_name === b.name, 409);
        if (table) {
          if (drop) await c.query('DROP TABLE ' + target + ' RESTRICT');
          else {
            check(valid(b.new_name) && !protectedNames.has(b.new_name));
            await c.query('ALTER TABLE ' + target + ' RENAME TO ' + quote(b.new_name));
            return { id: 'mac_ai.' + b.new_name };
          }
        } else {
          const cols = (await c.query(columns, [b.relation_id])).rows;
          const params: any[] = [],
            fields: string[] = [],
            casts: string[] = [];
          if (!drop) {
            check(
              b.values &&
                typeof b.values === 'object' &&
                !Array.isArray(b.values) &&
                Object.keys(b.values).length <= 128,
            );
            for (const [name, value] of Object.entries(b.values)) {
              const col = cols.find((x) => x.name === name);
              check(
                col &&
                  editable(col) &&
                  (value === null || (typeof value === 'string' && !value.includes('\0'))),
              );
              params.push(value);
              fields.push(quote(name));
              casts.push('$' + params.length + '::text::' + col.data_type);
            }
          }
          let statement: string;
          if (insert)
            statement =
              'INSERT INTO ' +
              target +
              (fields.length ? ` (${fields}) VALUES (${casts})` : ' DEFAULT VALUES');
          else {
            check(
              (drop || fields.length) &&
                Array.isArray(b.revision) &&
                b.revision.length === 2 &&
                b.revision.every((v: unknown) => typeof v === 'string'),
            );
            statement = drop
              ? 'DELETE FROM ONLY ' + target
              : 'UPDATE ONLY ' + target + ' SET ' + fields.map((f, i) => f + '=' + casts[i]).join(',');
            statement += ` WHERE ctid=$${params.length + 1}::text::tid AND xmin::text=$${params.length + 2}`;
            params.push(...b.revision);
          }
          check((await c.query(statement, params)).rowCount === 1, 409);
        }
        return { id };
      });
    } catch (e: any) {
      if (e instanceof HttpException) throw e;
      check(false, e.code?.startsWith('22') ? 422 : 409, 'Database change rejected');
    }
  }
}
