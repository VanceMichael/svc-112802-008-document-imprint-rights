import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedFromFixtures } from '../lib/seed.mjs';
import { createApp } from '../lib/server.mjs';

const NOW = '2026-11-28';

async function startServer() {
  const state = await seedFromFixtures(NOW);
  const server = createApp(state, { clock: () => NOW });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

async function call(base, method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

test('HTTP 服务：存量引用解析、访问视图与影响查询', async (t) => {
  const { server, base } = await startServer();
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const health = await call(base, 'GET', '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);

  const citation = await call(base, 'GET', '/citations/study:seal:6');
  assert.equal(citation.status, 200);
  assert.equal(citation.body.status.code, 'citable-only');
  assert.equal(citation.body.content, 'A-bundle');

  const access = await call(base, 'GET', '/access?channel=web&region=CN');
  assert.equal(access.status, 200);
  assert.equal(access.body.families[0].claimable, null);

  const impact = await call(base, 'GET', '/objects/A-root/impact');
  assert.equal(impact.status, 200);
  assert.deepEqual(impact.body.rightsAdjustments[0].removedRights, ['web']);

  const missing = await call(base, 'GET', '/citations/study:seal:404');
  assert.equal(missing.status, 404);
  const badAccess = await call(base, 'GET', '/access?channel=web');
  assert.equal(badAccess.status, 400);
});

test('HTTP 服务：新一批资料走同一业务流程', async (t) => {
  const { server, base } = await startServer();
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  let result = await call(base, 'POST', '/artifacts', { id: 'D-root', medium: '拓片', rightsHolder: 'family-q', source: 'family-q 藏' });
  assert.equal(result.status, 201);
  result = await call(base, 'POST', '/artifacts', { id: 'D-root', medium: '拓片', rightsHolder: 'family-q' });
  assert.equal(result.status, 409);
  result = await call(base, 'POST', '/artifacts', { id: 'D-txt', medium: '释文' });
  assert.equal(result.status, 400);
  result = await call(base, 'POST', '/artifacts', { id: 'D-txt', medium: '释文', rightsHolder: 'editor-w' });
  assert.equal(result.status, 201);
  result = await call(base, 'POST', '/artifacts', { id: 'D-bundle', medium: '网络展签', includes: ['D-root', 'D-txt'] });
  assert.equal(result.status, 201);

  result = await call(base, 'POST', '/licenses', { target: 'D-root', rights: ['web'], region: ['CN'] });
  assert.equal(result.status, 400);
  result = await call(base, 'POST', '/licenses', { target: 'D-root', rights: ['web'], region: ['CN'], actor: 'editor-w' });
  assert.equal(result.status, 403);
  result = await call(base, 'POST', '/licenses', { target: 'D-root', rights: ['web'], region: ['CN'], actor: 'family-q' });
  assert.equal(result.status, 201);
  result = await call(base, 'POST', '/licenses', { target: 'D-txt', rights: ['web'], region: ['CN'], actor: 'editor-w' });
  assert.equal(result.status, 201);

  result = await call(base, 'POST', '/releases', { content: 'D-bundle', channel: 'web', region: 'SG' });
  assert.equal(result.status, 422);
  assert.ok(result.body.details.failures.length > 0);
  result = await call(base, 'POST', '/releases', { content: 'D-bundle', channel: 'web', region: 'CN' });
  assert.equal(result.status, 201);
  const releaseId = result.body.id;
  const citationId = result.body.citation;

  result = await call(base, 'POST', `/releases/${releaseId}/claims`, { partner: 'univ-s' });
  assert.equal(result.status, 201);

  result = await call(base, 'POST', '/changes', {
    kind: '授权修订',
    target: 'D-root',
    license: { rights: ['catalog'], region: ['CN'] },
    actor: 'family-q',
  });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.withdrawn, [releaseId]);

  result = await call(base, 'GET', `/releases/${releaseId}`);
  assert.equal(result.body.status.code, 'takedown');

  result = await call(base, 'POST', '/changes', { kind: '撤换确认', ref: releaseId, partner: 'univ-s' });
  assert.equal(result.status, 201);
  assert.equal(result.body.takedown.state, '撤换完成');

  result = await call(base, 'GET', `/citations/${citationId}`);
  assert.equal(result.body.status.code, 'citable-only');

  result = await call(base, 'GET', '/feeds/content?channel=web&region=CN');
  assert.equal(result.body.entries.length, 0);
});
