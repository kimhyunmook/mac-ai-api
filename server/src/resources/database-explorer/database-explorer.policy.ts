import { Prisma } from '../../../generated/client';
export const protectedNames = new Set<string>([
  ...Object.values(Prisma.ModelName),
  '_sqlx_migrations',
  '_prisma_migrations',
]);
export const types = [
  'text',
  'integer',
  'bigint',
  'numeric',
  'boolean',
  'date',
  'timestamptz',
  'jsonb',
  'uuid',
];
export const valid = (n: string) =>
  typeof n === 'string' && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n) && Buffer.byteLength(n) <= 63;
export const mutable = (r: { schema_name: string; ordinary: boolean; table_name: string } | undefined) =>
  r?.schema_name === 'mac_ai' && r.ordinary && valid(r.table_name) && !protectedNames.has(r.table_name);
