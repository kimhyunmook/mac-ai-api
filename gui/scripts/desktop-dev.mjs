import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { closeProjectPorts } from './desktop-ports.mjs';

const gui = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
try {
  if (existsSync(root + '.env')) Object.assign(process.env, parseEnv(readFileSync(root + '.env', 'utf8')));
  const apiPort = Number(process.env.AI_API_PORT ?? '8080');
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535 || apiPort === 3000) {
    throw new Error('AI_API_PORT는 3000을 제외한 1~65535 정수여야 합니다.');
  }
  // Run before the Tauri CLI: its dev-URL readiness check must never see an old Next server.
  await closeProjectPorts([3000, apiPort], root);
  const child = spawn(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'dev', ...process.argv.slice(2)], {
    cwd: gui, stdio: 'inherit', env: process.env,
  });
  for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => child.kill(name));
  child.on('error', (cause) => { console.error(`[desktop] ${cause.message}`); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 130 : 0); });
} catch (cause) {
  console.error(`[desktop] ${cause.message}`);
  process.exitCode = 1;
}
