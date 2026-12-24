import { buildService } from './build-service.mjs';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const gui = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
buildService();
const settings = existsSync(root + '.env') ? parseEnv(readFileSync(root + '.env', 'utf8')) : {};
const env = { ...process.env };
for (const name of ['AI_API_KEY','AI_API_PORT','AI_CONTEXT_TOKENS','AI_MAX_OUTPUT_TOKENS','AI_REQUEST_TIMEOUT_SECONDS']) {
  if (settings[name]) env[name] = settings[name];
}
for (const name of ['DATABASE_URL','HUGGINGFACE_API_KEY','DESKTOP_WORKSPACE_TOKEN','SERVICE_TOKEN','MCP_EXTERNAL_SERVERS']) delete env[name];
if (!existsSync(root + 'backend/.venv/bin/python')) {
  execFileSync(process.env.UV_BIN || 'uv', ['sync', '--locked', '--project', 'backend'], {cwd: root, stdio: 'inherit'});
}
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3000'], {cwd: gui, stdio: 'inherit', env});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
