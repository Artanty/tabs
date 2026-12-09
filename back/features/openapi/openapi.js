// VENDORED from feat/back/features/openapi/v2/js-node/openapi.js — re-vendor on feature updates.
/**
 * openapi feature (js-node, v1) — runtime OpenAPI spec from the host's route table.
 *
 * Contract: back/spec/openapi.md. Mounted via the backend-slots loader
 * (FEAT_OPENAPI_SLOT=route); serves GET /openapi.json + GET /openapi/validate,
 * generated on every request from req.app._router.stack — the spec cannot
 * drift from the routes that exist. Pure ESM, no dependencies.
 *
 * Documentation source: JS has no docstrings, so a handler carries metadata:
 *
 *     const handler = (req, res) => res.json({ ok: true });
 *     handler.openapi = { summary: 'liveness', description: '…',
 *                         body: { a: 1 }, responses: { 200: { ok: true } },
 *                         auth: { header: 'Authorization', template: 'Bearer {{api_token}}' } };
 *
 * Absent metadata → auto-summary "METHOD /path" (counted as UNdocumented).
 * Undocumented routes are included, never hidden.
 */

export const kind = 'route';
export const defaultMount = '/';

const SKIP_METHODS = new Set(['head', 'options']);

function toOpenApiPath(expressPath) {
  // '/envs/:id' -> '/envs/{id}' (+ params)
  const params = [];
  const path = String(expressPath).replace(/:([A-Za-z0-9_]+)/g, (_, name) => {
    params.push({ name, in: 'path', required: true, schema: { type: 'string' } });
    return `{${name}}`;
  });
  return { path, params };
}

function iterOperations(app) {
  // walk the router stack; layers with .route are routes ( Express 4 )
  const ops = [];
  const stack = app._router ? app._router.stack : [];
  for (const layer of stack) {
    if (!layer || !layer.route) continue;
    const { path, params } = toOpenApiPath(layer.route.path);
    for (const method of Object.keys(layer.route.methods)) {
      if (SKIP_METHODS.has(method)) continue;
      const handlers = layer.route.stack || [];
      const meta = handlers
        .map((h) => h && h.handle && h.handle.openapi)
        .find(Boolean);
      ops.push({ method: method.toUpperCase(), path, params, meta: meta || null });
    }
  }
  ops.sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)));
  return ops;
}

function operation(op) {
  const auto = `${op.method} ${op.path}`;
  const out = { summary: (op.meta && op.meta.summary) || auto };
  if (op.meta && op.meta.description) out.description = String(op.meta.description);
  if (op.meta && op.meta.body != null && op.method !== 'GET') {
    out.requestBody = { content: { 'application/json': { example: op.meta.body } } };
  }
  if (op.meta && op.meta.auth && op.meta.auth.header) {
    // handler.openapi.auth = {header, template} — template only, secrets live
    // in consumer envs — NEVER real tokens here (the spec is public).
    out['x-noy-auth'] = { header: String(op.meta.auth.header), template: String(op.meta.auth.template ?? '') };
  }
  const responses = {};
  if (op.meta && op.meta.responses) {
    for (const code of Object.keys(op.meta.responses)) {
      responses[code] = {
        description: 'example response',
        content: { 'application/json': { example: op.meta.responses[code] } },
      };
    }
  }
  if (!Object.keys(responses).length) responses['200'] = { description: 'response' };
  out.responses = responses;
  return out;
}

function buildSpec(app) {
  let title = 'express-app';
  let version = '0';
  try {
    if (app.get && app.get('openapi title')) title = app.get('openapi title');
    if (app.get && app.get('openapi version')) version = String(app.get('openapi version'));
  } catch { /* app.get overridden by a route param consumer — keep defaults */ }
  const spec = { openapi: '3.0.3', info: { title, version }, servers: [], paths: {} };
  for (const op of iterOperations(app)) {
    const entry = spec.paths[op.path] = spec.paths[op.path] || {};
    const out = operation(op);
    if (op.params.length) out.parameters = op.params;
    entry[op.method.toLowerCase()] = out;
  }
  return spec;
}

export function openapiJson(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(buildSpec(req.app), null, 2));
}

export function openapiValidate(req, res) {
  const undocumented = [];
  let total = 0;
  for (const op of iterOperations(req.app)) {
    total += 1;
    if (!op.meta || !op.meta.summary) undocumented.push({ method: op.method, path: op.path });
  }
  res.json({
    request: 'completed',
    total,
    documented: total - undocumented.length,
    undocumented,
  });
}

export const routes = {
  'GET /openapi.json': openapiJson,
  'GET /openapi/validate': openapiValidate,
};
