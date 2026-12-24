import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPorts } from './desktop-ports.mjs';

test('rejects a busy loopback port without terminating its owner', async () => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await assert.rejects(checkPorts([port]), (error) => error.cause?.code === 'EADDRINUSE');
    assert.ok(server.listening);
  } finally {
    server.close();
  }
  await checkPorts([port]);
  await checkPorts([port]);
});
