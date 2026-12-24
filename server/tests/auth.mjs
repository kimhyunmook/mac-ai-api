import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

assert.equal(process.env.MAC_AI_LIVE_TEST, '1', 'Requires an isolated, unconfigured test instance');
const base = 'http://127.0.0.1:' + Number(process.env.AI_API_PORT);
async function request(path, body, status = 200) {
  const response = await fetch(base + '/api/auth/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + process.env.AI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, path);
  return response.json();
}
const credentials = { username: 'local.owner', password: randomUUID() };
assert.equal((await request('status')).setup, true);
await request('setup', { ...credentials, password: 'short' }, 400);
const first = await request('setup', credentials);
assert.equal((await request('status')).setup, false);
await request('setup', credentials, 409);
await request('login', { ...credentials, password: randomUUID() }, 401);
const second = await request('login', credentials);
assert.notEqual(first.token, second.token);
await request('logout', { token: first.token });
await request('verify', { token: first.token }, 401);
assert.deepEqual(await request('verify', { token: second.token }), { username: credentials.username });
await request('logout', { token: second.token });
for (let i = 0; i < 5; i++) await request('login', { ...credentials, password: randomUUID() }, 401);
await request('login', credentials, 429);
console.log('Owner authentication passed');
