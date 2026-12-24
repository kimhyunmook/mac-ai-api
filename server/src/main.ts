import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { EngineService } from './resources/engine/engine.service';
import { configureHttp } from './common/http';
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
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    logger: false,
    abortOnError: false,
    forceCloseConnections: true,
  });
  const engine = app.get(EngineService);
  configureHttp(app, engine, key);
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
