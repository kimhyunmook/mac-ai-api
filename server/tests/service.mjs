import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import operations from '../src/resources/internal/operations.json' with { type: 'json' };
assert.equal(process.env.MAC_AI_LIVE_TEST, '1', 'Use an isolated test database');
assert.match(operations['services.context.compose.chat_sessions2'][1], /AND session_memory_version=\$3/);
const base = 'http://127.0.0.1:' + Number(process.env.AI_API_PORT);
async function api(path, method = 'GET', body, status = 200, token = process.env.AI_API_KEY) {
  const r = await fetch(base + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(r.status, status, method + ' ' + path + ' returned ' + r.status);
  return r.json();
}
assert.equal(operations['service.ping'][1], 'SELECT 1');
await api('/Internal/data/begin', 'POST', { args: [] }, 401);
await api('/internal/data/begin', 'POST', { args: [] }, 401);
await api('/api/sessions', 'GET', undefined, 401, 'bad');
for (const path of [
  'openapi',
  'api/admin/database',
  'api/admin/knowledge',
  'api/training/jobs',
  'api/skills',
  'api/mcp',
  'api/huggingface/jobs',
  'api/datasets',
  'api/trained-models',
  'api/model-settings/active',
])
  await api('/' + path);
const spec = await api('/openapi');
assert.ok(!Object.keys(spec.paths).some((path) => path.startsWith('/internal/')));
for (const [path, method, dto] of [
  ['/api/sessions/{session}/turns', 'post', 'BeginTurnDto'],
  ['/api/admin/knowledge', 'put', 'UpdateDocumentDto'],
  ['/api/admin/database/tables', 'post', 'CreateTableDto'],
  ['/api/mcp', 'post', 'ChangeMcpDto'],
]) {
  const ref = spec.paths[path]?.[method]?.requestBody?.content?.['application/json']?.schema?.$ref;
  assert.equal(ref, '#/components/schemas/' + dto);
  assert.ok(spec.components.schemas[dto].required.length);
}
await api('/api/sessions', 'POST', { dir: 123 }, 400);
await api('/api/sessions/0', 'GET', undefined, 400);
await api('/api/sessions/1/turns', 'POST', { endpoint: '/unknown', request_body: {} }, 400);
await api('/api/admin/knowledge', 'POST', { title: 'bad', content: 'body', enabled: 'false' }, 422);
await api('/api/mcp', 'POST', { name: 'sample', action: 'tool', enabled: 'true' }, 422);
await api('/api/huggingface/jobs?limit=0', 'GET', undefined, 422);
await api('/api/huggingface/jobs?limit=1&offset=0');
await api('/api/admin/database?page=0', 'GET', undefined, 422);
await api(
  '/api/admin/database/tables',
  'POST',
  { name: 'invalid', columns: [{ name: 'field', type: 'text', required: 'true' }] },
  422,
);
const session = '/api/sessions/' + (await api('/api/sessions', 'POST', {})).id;
const request = { endpoint: '/api/chat', request_body: { messages: [{ role: 'user', content: 'hello' }] } };
const turn = session + '/turns/' + (await api(session + '/turns', 'POST', request)).id;
await api(session + '/turns', 'POST', request, 409);
await api(session, 'DELETE', undefined, 409);
await api(turn + '/cancel', 'POST', undefined, 401, 'bad');
await api(turn + '0/cancel', 'POST', undefined, 404);
await api(turn + '/cancel', 'POST');
await api(turn + '/cancel', 'POST');
await api(turn, 'PUT', { status: 'completed', assistant: 'late' }, 409);
const next = session + '/turns/' + (await api(session + '/turns', 'POST', request)).id;
for (let i = 0; i < 2; i++) await api(next, 'PUT', { status: 'failed', assistant: 'partial' });
assert.deepEqual(
  (await api(session)).turns.map((t) => t.messages.length),
  [1, 2],
);
assert.equal((await api(session + '/context')).turns.length, 0);
await api(session, 'DELETE');
await api(session, 'DELETE', undefined, 404);
const knowledge = '/api/admin/knowledge',
  body = { title: '분리 검증', content: '본문', enabled: false };
const { id } = await api(knowledge, 'POST', body, 201);
const doc = await api(knowledge + '?id=' + id);
assert.equal(doc.revision, 1);
await api(knowledge, 'PUT', { ...doc, content: '수정' });
await api(knowledge, 'PUT', doc, 409);
await api(knowledge, 'DELETE', { id, revision: 2 });
const db = '/api/admin/database',
  name = 'verify_' + randomUUID().replaceAll('-', '');
for (const target of ['chat_sessions', 'knowledge_documents', '_prisma_migrations', '_sqlx_migrations'])
  await api(
    db + '/tables',
    'DELETE',
    { name: target, relation_id: 1, confirmation: 'mac_ai.' + target },
    403,
  );
for (const columns of [
  [{ name: 'id', type: 'text' }],
  [{ name: 'v', type: 'text;' }],
  [{ name: 'bad"name', type: 'text' }],
])
  await api(db + '/tables', 'POST', { name, columns }, 422);
await api(db + '/tables', 'POST', { name, columns: [{ name: 'value', type: 'text' }] }, 201);
const url = db + '?table=mac_ai.' + name;
const relation_id = (await api(url)).tables.find((t) => t.name === name).dropId;
const target = { name, relation_id };
await api(db + '/records', 'POST', { ...target, values: { value: 'ok' } }, 201);
const data = (await api(url)).data;
assert.deepEqual(data.orderBy, ['id']);
const row = { ...target, revision: data.revisions[0] };
await api(db + '/records', 'PATCH', { ...row, values: { value: 'updated' } });
await api(db + '/records', 'DELETE', row, 409);
await api(db + '/tables', 'DELETE', target, 422);
await api(db + '/tables', 'DELETE', { ...target, confirmation: 'mac_ai.' + name });
console.log('Service contracts passed');
