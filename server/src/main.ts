import 'reflect-metadata';
import { All, Controller, Inject, Module, Req, Res, HttpException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Request, Response, json, NextFunction } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Engine, paths } from './engine';
import { Internal, Data } from './data';
import { Sessions } from './sessions';
import { Catalog } from './catalog';
import { Admin } from './admin';

@Controller()
class Gateway {
  constructor(@Inject(Engine) private engine: Engine) {}
  @All('*path') proxy(@Req() req: Request, @Res() res: Response) {
    this.engine.relay(req, res);
  }
}
@Module({
  imports: [ConfigModule.forRoot({ ignoreEnvFile: true })],
  providers: [Engine, Data],
  controllers: [Internal, Sessions, Admin, Catalog, Gateway],
})
class Service {}
function fail(req: Request, res: Response, status: number, message: string) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const error = {
    message,
    type:
      status === 401
        ? 'authentication_error'
        : status === 413
          ? 'request_too_large'
          : status === 404
            ? 'not_found_error'
            : 'invalid_request_error',
  };
  res
    .status(status)
    .json(
      req.path === '/v1/messages'
        ? { type: 'error', error }
        : req.path.startsWith('/v1/')
          ? { error }
          : { error: message },
    );
}
async function main() {
  const key = process.env.AI_API_KEY ?? '',
    port = Number(process.env.AI_API_PORT || 8080);
  if (
    !/^[!-~]{32,}$/.test(key) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(process.env.DATABASE_URL!).hostname)
  )
    throw Error('Configuration');
  const app = await NestFactory.create(Service, {
    bodyParser: false,
    logger: false,
    abortOnError: false,
    forceCloseConnections: true,
  });
  const engine = app.get(Engine);
  const express = app.getHttpAdapter().getInstance();
  express.set('case sensitive routing', true);
  express.set('strict routing', true);
  express.set('json replacer', (_k: string, v: any) => (typeof v === 'bigint' ? String(v) : v));
  express.disable('x-powered-by');
  const origins = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:43127',
    'tauri://localhost',
    'http://tauri.localhost',
  ];
  const doc = new DocumentBuilder()
    .setTitle('Mac AI')
    .setVersion('1')
    .addBearerAuth()
    .addSecurityRequirements('bearer')
    .build();
  const schema = SwaggerModule.createDocument(app, doc);
  for (const path of Object.keys(schema.paths)) if (path.includes('*') || path.includes('{path}')) delete schema.paths[path];
  for (const [path, methods] of paths)
    for (const m of methods.split(',')) {
      const item: any = (schema.paths[path] ??= {});
      item[m] ??= {
        responses: { default: { description: 'AI Engine response or event stream' } },
        parameters: [...path.matchAll(/\{(\w+)\}/g)].map((x) => ({
          name: x[1],
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
      };
    }
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.origin && !origins.includes(req.headers.origin))
      return fail(req, res, 403, 'Origin is not allowed');
    if (req.method === 'GET' && req.path === '/health') return res.json({ status: 'ok' });
    const internal = req.path.toLowerCase().startsWith('/internal/');
    if (!/^\/[A-Za-z0-9_./-]+$/.test(req.path) || req.path.includes('//') || req.originalUrl[0] !== '/')
      return fail(req, res, 404, 'Not found');
    const auth = req.get('authorization');
    const supplied = Buffer.from(
      auth?.startsWith('Bearer ')
        ? auth.slice(7)
        : !auth && req.path === '/v1/messages'
          ? (req.get('x-api-key') ?? '')
          : '',
    );
    const expected = Buffer.from(internal ? engine.token : key);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return fail(req, res, 401, 'Invalid API key');
    if (req.path === '/openapi' && req.method === 'GET') return res.json(schema);
    const limit = internal
      ? '16mb'
      : req.path === '/chat'
        ? '16kb'
        : /^\/api\/(sessions|datasets)/.test(req.path)
          ? '4mb'
          : '1mb';
    json({ limit, type: () => true })(req, res, (err) =>
      err ? fail(req, res, err.status || 400, 'Invalid request body') : next(),
    );
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
  app.useGlobalFilters({
    catch(e, host) {
      const h = host.switchToHttp();
      const status =
        e instanceof HttpException ? e.getStatus() : ['23505', 'P2002'].includes(e.code) ? 409 : 500;
      fail(
        h.getRequest(),
        h.getResponse(),
        status,
        e instanceof HttpException ? e.message : status === 409 ? 'Conflict' : 'Internal service error',
      );
    },
  });
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await engine.stop();
    await app.close();
  }
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  await app.listen(port, '127.0.0.1');
  await engine.start(port);
  if (process.env.DESKTOP_PARENT_PID)
    setInterval(() => {
      if (process.ppid !== Number(process.env.DESKTOP_PARENT_PID)) void stop();
    }, 1000).unref();
}
main().catch((err) => {
  console.error('Service startup failed', err.name, err.code ?? '');
  process.exit(1);
});
