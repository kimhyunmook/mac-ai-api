import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function lsof(args) {
  try { return execFileSync('lsof', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (cause) {
    if (cause.status === 1 && !String(cause.stderr ?? '').trim()) return '';
    throw new Error('포트 프로세스를 확인하지 못했습니다. lsof 실행 권한을 확인하세요.', { cause });
  }
}
function canonical(value) {
  try { return realpathSync(value); } catch { return value; }
}
export function listeners(port) {
  return [...new Set(lsof(['-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'])
    .split('\n').filter((line) => /^p\d+$/.test(line)).map((line) => Number(line.slice(1))))];
}
export function inspect(pid) {
  const cwd = lsof(['-a', '-p', String(pid), '-d', 'cwd', '-Fn']).split('\n').find((line) => line.startsWith('n'))?.slice(1);
  const executable = lsof(['-a', '-p', String(pid), '-d', 'txt', '-Fn']).split('\n').find((line) => line.startsWith('n'))?.slice(1);
  const markers = lsof(['-a', '-p', String(pid), '-Fn']).split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1));
  return { pid, cwd: cwd ? canonical(cwd) : '', executable: executable ? canonical(executable) : '', markers };
}
export function ownedServer(info, root) {
  root = canonical(root);
  const executable = canonical(info.executable);
  const cwd = canonical(info.cwd);
  const rust = ['debug', 'release'].some((profile) => executable === path.join(root, 'target', profile, 'mac-ai-api'));
  const next = path.basename(executable) === 'node' && [path.join(root, 'gui'), path.join(root, 'gui/.next/standalone')].includes(cwd);
  const python = executable === canonical(path.join(root, 'backend/.venv/bin/python'))
    && cwd === path.join(root, 'backend')
    && info.markers?.includes(path.join(root, 'backend/.run', `api-${info.pid}.json`));
  return rust || next || Boolean(python);
}

// Dependency injection keeps termination and PID-reuse protection testable without killing live servers.
export async function closeProjectPorts(ports, root, options = {}) {
  const find = options.listeners ?? listeners;
  const identify = options.inspect ?? inspect;
  const signal = options.kill ?? ((pid, name) => process.kill(pid, name));
  const pause = options.delay ?? delay;
  const log = options.log ?? console.log;
  const pending = new Map();
  for (const port of ports) {
    for (const pid of find(port)) {
      const info = identify(pid);
      if (!ownedServer(info, root)) {
        throw new Error(`${port} 포트는 다른 프로그램이 사용 중입니다 (PID ${pid}, ${info.executable || '실행 파일 확인 불가'}). 해당 프로그램을 종료하거나 AI_API_PORT를 변경하세요.`);
      }
      pending.set(pid, info);
    }
  }
  const stop = (pid, expected, name) => {
    const current = identify(pid);
    if (!current.executable) return;
    if (current.executable !== expected.executable || current.cwd !== expected.cwd) {
      throw new Error(`PID ${pid}의 실행 정보가 변경되어 종료를 중단했습니다.`);
    }
    try { signal(pid, name); }
    catch (cause) { if (cause.code !== 'ESRCH') throw new Error(`기존 서버 PID ${pid} 종료 실패: ${cause.message}`, { cause }); }
  };
  for (const [pid, info] of pending) {
    log(`[desktop] 기존 프로젝트 서버 종료: PID ${pid}`);
    stop(pid, info, 'SIGTERM');
  }
  for (let attempt = 0; attempt < 200; attempt++) {
    const active = new Set(ports.flatMap(find));
    if (!active.size) return;
    for (const pid of active) if (!pending.has(pid)) throw new Error(`정리 중 다른 프로세스가 포트를 열었습니다 (PID ${pid}). 다시 실행하세요.`);
    if (attempt === 179) for (const pid of active) stop(pid, pending.get(pid), 'SIGKILL');
    await pause(100);
  }
  throw new Error('기존 서버 포트가 닫히지 않았습니다. 서버 프로세스를 확인하세요.');
}
