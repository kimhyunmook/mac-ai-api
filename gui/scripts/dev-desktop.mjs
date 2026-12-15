import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const gui = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
if (existsSync(root + '.env')) process.loadEnvFile(root + '.env');
if (!existsSync(root + 'backend/.venv/bin/python')) {
  execFileSync(process.env.UV_BIN || 'uv', ['sync', '--locked', '--project', 'backend'], {cwd: root, stdio: 'inherit'});
}
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3000'], {cwd: gui, stdio: 'inherit', env: process.env});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
