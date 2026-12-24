import ts from 'typescript';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
// Nest uses design:paramtypes for constructor injection and DTO validation.
// Preserve this metadata only in application code. Bundle generated Prisma normally.
const decorators = {
  name: 'nest-decorators',
  setup(build) {
    build.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
      if (!path.startsWith(process.cwd() + '/src/')) return;
      const { outputText } = ts.transpileModule(await readFile(path, 'utf8'), {
        fileName: path,
        compilerOptions: {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.ESNext,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
        },
      });
      return { contents: outputText, loader: 'js' };
    });
  },
};
await build({
  plugins: [decorators],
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
