import { build } from 'esbuild';
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/server.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  loader: { '.txt': 'text', '.sql': 'text' },
  external: [
    '@nestjs/microservices*',
    '@nestjs/websockets*',
    'class-transformer/storage',
    'pg-native',
    '@fastify/static',
    'swagger-ui-dist',
  ],
  logLevel: 'warning',
});
