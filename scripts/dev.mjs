import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { checkPorts } from '../gui/scripts/desktop-ports.mjs';
import { prepareServices, readSettings, startNext } from '../gui/scripts/dev-services.mjs';

const server = fileURLToPath(new URL('../server/', import.meta.url));
const settings = readSettings();
const apiPort = Number(settings.AI_API_PORT || 8080);
const guiPort = Number(process.env.PORT || 3000);
const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}

function track(child, name) {
  children.add(child);
  child.once('error', () => {
    console.error(`[dev] ${name} 실행에 실패했습니다.`);
    stop(1);
  });
  child.once('exit', () => {
    children.delete(child);
    if (!stopping) {
      console.error(`[dev] ${name} 서버가 종료되어 나머지 서버도 종료합니다.`);
      stop(1);
    }
  });
}

async function start() {
  if (![apiPort, guiPort].every(p => Number.isInteger(p) && p > 0 && p <= 65535) || apiPort === guiPort) {
    throw Error('PORT와 AI_API_PORT에는 서로 다른 1~65535 정수를 지정하세요.');
  }
  if (!settings.AI_API_KEY || !settings.DATABASE_URL) {
    throw Error('루트 .env의 AI_API_KEY와 DATABASE_URL을 확인하세요.');
  }
  await checkPorts([guiPort, apiPort]);
  prepareServices();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));

  // Nest owns the Python engine and shuts it down when the service exits.
  const env = { ...settings, AI_API_PORT: String(apiPort), DESKTOP_PARENT_PID: String(process.pid) };
  delete env.MAC_AI_ENGINE;
  delete env.DESKTOP_WORKSPACE_TOKEN;
  track(spawn(process.execPath, ['dist/server.cjs'], { cwd: server, env, stdio: 'inherit' }), 'NestJS');
  const api = 'http://127.0.0.1:' + apiPort;
  const deadline = Date.now() + 45000;
  while (!stopping && Date.now() < deadline) {
    // The engine must be available even when Ollama is offline.
    const response = await fetch(api + '/api/model-settings/active', {
      headers: { Authorization: 'Bearer ' + settings.AI_API_KEY },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    }).catch(() => null);
    if (response) {
      const state = await response.json().catch(() => null);
      if (!stopping && response.ok && typeof state?.active === 'string') {
        console.log('[dev] NestJS와 Python AI Engine 준비 완료', api);
        track(startNext(env, guiPort), 'Next.js');
        return;
      }
    }
    await delay(250);
  }
  if (!stopping) throw Error('API 준비 시간이 초과됐습니다. DB와 Python 실행 환경을 확인하세요.');
}

start().catch(error => {
  console.error('[dev]', error.message);
  stop(1);
});
