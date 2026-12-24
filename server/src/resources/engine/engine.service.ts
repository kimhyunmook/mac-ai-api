import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import { createServer, AddressInfo } from 'node:net';
import { once } from 'node:events';
import { join } from 'node:path';
import { request } from 'node:http';
import { Request, Response } from 'express';
import { check } from '../../common/check';
import routes from './routes.txt';

interface EngineState {
  active: string;
  model: string | null;
  key: string | null;
  enabled: boolean;
  error: string | null;
  sessions: string[];
}
export const paths = routes
  .trim()
  .split('\n')
  .map((line) => line.split('\t'));
const allowed = paths.map(([path, methods]) => ({
  pattern: new RegExp('^' + path.replace(/\{\w+\}/g, '[a-zA-Z0-9_-]+') + '$'),
  methods: methods.split(','),
}));
const secret = () => randomBytes(32).toString('hex');
@Injectable()
export class EngineService {
  readonly token = secret();
  private key = secret();
  private port = 0;
  private child?: ChildProcess;
  private stopping = false;
  async start(servicePort: number) {
    const socket = createServer();
    socket.listen(0, '127.0.0.1');
    await once(socket, 'listening');
    this.port = (socket.address() as AddressInfo).port;
    socket.close();
    const backend = join(__dirname, '../../backend');
    const packaged = process.env.MAC_AI_ENGINE;
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) =>
        /^(HOME|USER|LANG|PATH|TMPDIR|OLLAMA_MODEL|AI_.*|HF_DOWNLOAD_MAX_BYTES|HUGGINGFACE_API_KEY|MCP_EXTERNAL_SERVERS|DESKTOP_WORKSPACE_TOKEN|MCP_.*)$/.test(
          k,
        ),
      ),
    );
    this.child = spawn(packaged || join(backend, '.venv/bin/python'), packaged ? [] : ['launcher.py'], {
      cwd: packaged ? __dirname : backend,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        ...env,
        AI_API_KEY: this.key,
        AI_API_PORT: String(this.port),
        SERVICE_URL: 'http://127.0.0.1:' + servicePort,
        SERVICE_TOKEN: this.token,
        DESKTOP_PARENT_PID: String(process.pid),
      },
    });
    this.child.once('exit', () => {
      if (!this.stopping) process.emit('SIGTERM');
    });
    this.child.once('error', () => process.emit('SIGTERM'));
  }
  state() {
    return this.call<EngineState>('state');
  }
  cancel(session: string, turn: string) {
    return this.call('cancel/' + session + '/' + turn, 'POST');
  }
  private async call<T = unknown>(path: string, method = 'GET') {
    try {
      const r = await fetch('http://127.0.0.1:' + this.port + '/internal/' + path, {
        method,
        headers: { authorization: 'Bearer ' + this.key },
        signal: AbortSignal.timeout(12000),
        redirect: 'error',
      });
      if (r.ok) return (await r.json()) as T;
    } catch {}
    check(false, 503, 'AI engine unavailable');
  }
  index() {
    void this.call('index', 'POST').catch(() => {});
  }
  relay(req: Request, res: Response) {
    check(
      allowed.some((x) => x.pattern.test(req.path) && x.methods.includes(req.method.toLowerCase())),
      404,
    );
    const headers: Record<string, string> = {
      authorization: 'Bearer ' + this.key,
      'content-type': 'application/json',
    };
    for (const h of [
      'accept',
      'anthropic-version',
      'x-studio-turn',
      'x-desktop-workspace-token',
      'x-desktop-agent-ticket',
    ]) {
      const value = req.get(h);
      if (value) headers[h] = value;
    }
    const upstream = request(
      { hostname: '127.0.0.1', port: this.port, path: req.originalUrl, method: req.method, headers },
      (r) => {
        res.status(r.statusCode || 502);
        for (const h of [
          'content-type',
          'content-encoding',
          'retry-after',
          'cache-control',
          'x-accel-buffering',
        ]) {
          const value = r.headers[h];
          if (value) res.setHeader(h, value);
        }
        res.flushHeaders();
        r.on('error', () => res.destroy());
        r.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.destroyed) {
        if (res.headersSent) res.destroy();
        else res.status(503).json({ error: 'AI engine unavailable' });
      }
    });
    upstream.setTimeout(1000 * (Number(process.env.AI_REQUEST_TIMEOUT_SECONDS || 600) + 30), () =>
      upstream.destroy(),
    );
    res.once('close', () => upstream.destroy());
    upstream.end(req.body == null ? undefined : JSON.stringify(req.body));
  }

  async stop() {
    this.stopping = true;
    const p = this.child;
    if (p?.pid && p.exitCode === null && !p.signalCode) {
      const timer = setTimeout(() => p.kill('SIGKILL'), 13000);
      p.kill('SIGTERM');
      await once(p, 'exit');
      clearTimeout(timer);
    }
  }
}
