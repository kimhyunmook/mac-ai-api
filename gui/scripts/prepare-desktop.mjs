import { buildService } from './build-service.mjs';
import { cp, mkdir, rm, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bundleMcp } from './bundle-mcp.mjs';
const gui = fileURLToPath(new URL('../', import.meta.url));
const root = path.dirname(gui);
buildService();
execFileSync('npm', ['run', 'build'], {cwd: gui, stdio: 'inherit'});
execFileSync(path.join(root, 'ai/.venv/bin/python'), ['scripts/build-python.py'], {cwd: root, stdio: 'inherit'});
const output = path.join(gui, 'src-tauri/resources');
await rm(output, {recursive: true, force: true});
await mkdir(output, {recursive: true});
await cp(path.join(gui, '.next/standalone'), path.join(output, 'next'), {recursive: true});
await cp(path.join(gui, '.next/static'), path.join(output, 'next/.next/static'), {recursive: true});
// Portable Node has no Homebrew libnode dependency; copying system Node is insufficient.
await cp(path.join(gui, 'node_modules/node/bin/node'), path.join(output, 'node'));
await cp(path.join(root, 'server/dist/server.cjs'), path.join(output, 'server.cjs'));
await cp(path.join(root, 'ai/dist/mac-ai-api'), path.join(output, 'python-api'), {recursive: true, verbatimSymlinks: true});
await bundleMcp(gui, path.join(output, 'mcp'));
await cp(path.join(gui, 'scripts/next-parent.mjs'), path.join(output, 'next-parent.mjs'));
await chmod(path.join(output, 'node'), 0o755);
await chmod(path.join(output, 'python-api/mac-ai-api'), 0o755);
// Credentials are supplied at runtime, never copied into the bundle.
await rm(path.join(output, 'next/.env'), {force: true});
await rm(path.join(output, 'next/.env.local'), {force: true});
