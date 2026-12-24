import { defineConfig } from 'prisma/config';
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (url) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('Local PostgreSQL required');
  if (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'mac_ai') throw Error('Unexpected schema');
  url.searchParams.set('schema', 'mac_ai');
}
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: url?.href },
});
