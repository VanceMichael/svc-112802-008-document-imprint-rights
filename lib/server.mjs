// HTTP 适配层：仅使用 node:http，路由到 lib/service.mjs 的业务操作。
import { createServer } from 'node:http';
import {
  ServiceError,
  accessView,
  catalogFeed,
  claimRelease,
  contentFeed,
  getArtifact,
  getRelease,
  grantLicense,
  objectImpact,
  registerArtifact,
  registerChange,
  requestRelease,
  resolveCitation,
} from './service.mjs';

const MAX_BODY = 1024 * 1024;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ServiceError(413, '请求体过大');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ServiceError(400, '请求体须为 JSON');
  }
}

function send(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2) + '\n');
}

export function createApp(state, options = {}) {
  const clock = options.clock ?? (() => new Date().toISOString());
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const now = clock();
      let result;
      let status = 200;

      if (req.method === 'GET' && url.pathname === '/healthz') {
        result = { ok: true };
      } else if (req.method === 'POST' && url.pathname === '/artifacts') {
        result = registerArtifact(state, await readBody(req));
        status = 201;
      } else if (req.method === 'GET' && segments.length === 2 && segments[0] === 'artifacts') {
        result = getArtifact(state, segments[1]);
      } else if (req.method === 'POST' && url.pathname === '/licenses') {
        const body = await readBody(req);
        if (!body.actor) throw new ServiceError(400, '缺少必填字段：actor');
        result = grantLicense(state, body, body.actor);
        status = 201;
      } else if (req.method === 'POST' && url.pathname === '/changes') {
        const body = await readBody(req);
        if (body.kind === '授权修订' && !body.actor) throw new ServiceError(400, '缺少必填字段：actor');
        result = registerChange(state, body, now, body.actor);
        status = 201;
      } else if (req.method === 'POST' && url.pathname === '/releases') {
        result = requestRelease(state, await readBody(req), now);
        status = 201;
      } else if (req.method === 'GET' && segments.length === 2 && segments[0] === 'releases') {
        result = getRelease(state, segments[1], now);
      } else if (
        req.method === 'POST' &&
        segments.length === 3 &&
        segments[0] === 'releases' &&
        segments[2] === 'claims'
      ) {
        const body = await readBody(req);
        result = claimRelease(state, segments[1], body.partner, now);
        status = 201;
      } else if (req.method === 'GET' && segments.length === 2 && segments[0] === 'citations') {
        result = resolveCitation(state, segments[1], now);
      } else if (
        req.method === 'GET' &&
        segments.length === 3 &&
        segments[0] === 'objects' &&
        segments[2] === 'impact'
      ) {
        result = objectImpact(state, segments[1], now);
      } else if (req.method === 'GET' && url.pathname === '/access') {
        result = accessView(
          state,
          {
            channel: url.searchParams.get('channel'),
            region: url.searchParams.get('region'),
            at: url.searchParams.get('at') ?? undefined,
          },
          now,
        );
      } else if (req.method === 'GET' && url.pathname === '/feeds/catalog') {
        result = catalogFeed(
          state,
          {
            region: url.searchParams.get('region') ?? undefined,
            at: url.searchParams.get('at') ?? undefined,
          },
          now,
        );
      } else if (req.method === 'GET' && url.pathname === '/feeds/content') {
        result = contentFeed(
          state,
          {
            channel: url.searchParams.get('channel'),
            region: url.searchParams.get('region') ?? undefined,
            at: url.searchParams.get('at') ?? undefined,
          },
          now,
        );
      } else {
        throw new ServiceError(404, '未知的请求路径：' + req.method + ' ' + url.pathname);
      }

      send(res, status, result);
    } catch (error) {
      if (error instanceof ServiceError) {
        send(res, error.status, { error: error.message, details: error.details ?? null });
      } else {
        console.error(error);
        send(res, 500, { error: '服务内部错误' });
      }
    }
  });
}
