import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const gui = fileURLToPath(new URL('../', import.meta.url));
export function buildService() {
  const bin = path.join(gui, 'node_modules/node/bin');
  execFileSync('npm', ['run', 'build'], {
    cwd: path.resolve(gui, '../server'),
    env: { ...process.env, PATH: [bin, process.env.PATH].join(path.delimiter) },
    stdio: 'inherit',
  });
}
