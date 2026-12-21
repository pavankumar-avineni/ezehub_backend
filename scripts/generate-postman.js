/**
 * Builds the Postman collection and environments from the live Swagger spec, so they always match the API.
 *
 *   npm run postman:generate        writes backend/postman/*.json
 *
 * Folders follow the Swagger tags ("Tenant - Residents" becomes Tenant > Residents). The collection saves
 * `accessToken` / `refreshToken` from any login, OTP or refresh response, so sign in once and every other
 * request is authorised. Endpoints marked `security: []` in the spec are sent without a token.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import spec from '../src/config/swagger.js';
import config from '../src/config/index.js';

const OUT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../postman');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const PRODUCTION_URL = 'https://ezehub-backend.onrender.com';
const LOGIN_PATHS = new Set(['/auth/login', '/auth/platform/login', '/auth/tenant/login']);

// A fixed id per name keeps re-imports updating the same collection instead of duplicating it.
const stableId = (name) => {
  const h = createHash('sha1').update(name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

// ── schema helpers ────────────────────────────────────────────────────
const deref = (node, depth = 0) => {
  if (!node || typeof node !== 'object' || depth > 8) return node;
  if (node.$ref?.startsWith('#/')) {
    const target = node.$ref.slice(2).split('/').reduce((acc, key) => acc?.[key], spec);
    return deref(target, depth + 1);
  }
  return node;
};

const sampleString = (name, schema) => {
  if (schema.format === 'date') return '2026-01-15';
  if (schema.format === 'date-time') return '2026-01-15T10:00:00.000Z';
  if (schema.format === 'email') return 'user@example.com';
  if (schema.format === 'uri') return 'https://example.com/file.png';
  if (/email/i.test(name)) return 'user@example.com';
  if (/phone|mobile/i.test(name)) return '9876543210';
  if (/password/i.test(name)) return 'Password@123';
  if (/^otp$/i.test(name)) return '123456';
  if (/pincode/i.test(name)) return '560001';
  if (/ifsc/i.test(name)) return 'HDFC0001234';
  if (/upi/i.test(name)) return 'name@upi';
  let value = 'Sample text';
  if (schema.minLength && value.length < schema.minLength) value = value.padEnd(schema.minLength, 'x');
  if (schema.maxLength && value.length > schema.maxLength) value = value.slice(0, schema.maxLength);
  return value;
};

const sampleNumber = (name, schema) => {
  if (name === 'year') return new Date().getFullYear();
  let value = 1;
  if (schema.minimum !== undefined && value < schema.minimum) value = schema.minimum;
  if (schema.maximum !== undefined && value > schema.maximum) value = schema.maximum;
  return value;
};

const merged = (schema) => {
  const resolved = deref(schema) || {};
  if (!resolved.allOf) return resolved;
  return resolved.allOf.map(deref).reduce((acc, part) => ({
    ...acc, ...part, properties: { ...acc.properties, ...part.properties }, required: [...(acc.required || []), ...(part.required || [])],
  }), { ...resolved, allOf: undefined });
};

/** A valid example value for a schema. `overrides` replaces named top-level properties (e.g. tokens). */
const sample = (rawSchema, name = '', depth = 0, overrides = {}, method = 'post') => {
  const schema = merged(rawSchema);
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  const variant = schema.oneOf?.[0] || schema.anyOf?.[0];
  if (variant) return sample(variant, name, depth, overrides, method);

  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  if (type === 'object' || schema.properties) {
    const properties = schema.properties || {};
    const required = (schema.required || []).filter((key) => properties[key]);
    // When nothing is required, show a few fields so the example is not empty (fewer for updates).
    const keys = required.length ? required : Object.keys(properties).slice(0, ['put', 'patch'].includes(method) ? 2 : 6);
    const out = {};
    for (const key of keys) out[key] = key in overrides ? overrides[key] : depth > 3 ? null : sample(properties[key], key, depth + 1, {}, method);
    return out;
  }
  if (type === 'array') return depth > 3 || !schema.items ? [] : [sample(schema.items, name, depth + 1, {}, method)];
  if (type === 'integer' || type === 'number') return sampleNumber(name, schema);
  if (type === 'boolean') return false;
  return sampleString(name, schema);
};

const describeFields = (schema) => {
  const resolved = merged(schema);
  const required = new Set(resolved.required || []);
  return Object.entries(resolved.properties || {}).slice(0, 40).map(([key, raw]) => {
    const def = merged(raw);
    const type = def.format === 'binary' ? 'file' : def.type === 'array' ? `${merged(def.items).type || 'any'}[]` : def.type || 'object';
    const extra = def.enum ? ` One of: ${def.enum.join(', ')}.` : '';
    const text = def.description ? ` ${def.description.replace(/\s+/g, ' ')}` : '';
    return `- \`${key}\` (${type}${required.has(key) ? ', required' : ''})${text}${extra}`;
  });
};

// ── request builder ───────────────────────────────────────────────────
const paramValue = (param) => {
  const schema = merged(param.schema || {});
  if (schema.example !== undefined) return String(schema.example);
  if (schema.default !== undefined) return String(schema.default);
  if (schema.enum?.length) return String(schema.enum[0]);
  if (schema.type === 'integer' || schema.type === 'number') return '1';
  if (schema.type === 'boolean') return 'true';
  return param.in === 'path' ? 'value' : '';
};

const buildRequest = (method, apiPath, pathItem, operation) => {
  const hostVar = pathItem.servers?.length ? '{{rootUrl}}' : '{{baseUrl}}';
  const parameters = [...(pathItem.parameters || []), ...(operation.parameters || [])].map(deref);
  const segments = apiPath.split('/').filter(Boolean).map((part) => part.replace(/^\{(\w+)\}$/, ':$1'));

  const query = parameters.filter((p) => p.in === 'query').map((p) => ({
    key: p.name, value: paramValue(p), disabled: !p.required, ...(p.description && { description: p.description }),
  }));
  const variable = parameters.filter((p) => p.in === 'path').map((p) => ({
    key: p.name, value: paramValue(p), ...(p.description && { description: p.description }),
  }));
  const enabledQuery = query.filter((q) => !q.disabled).map((q) => `${q.key}=${q.value}`).join('&');
  const url = {
    raw: `${hostVar}/${segments.join('/')}${enabledQuery ? `?${enabledQuery}` : ''}`,
    host: [hostVar],
    path: segments,
    ...(query.length && { query }),
    ...(variable.length && { variable }),
  };

  const header = parameters.filter((p) => p.in === 'header').map((p) => ({
    key: p.name, value: /idempotency/i.test(p.name) ? '{{$guid}}' : paramValue(p), disabled: !p.required,
    ...(p.description && { description: p.description }),
  }));

  const overrides = { refreshToken: '{{refreshToken}}', ...(LOGIN_PATHS.has(apiPath) && { email: '{{loginEmail}}', password: '{{loginPassword}}' }) };
  const content = operation.requestBody?.content || {};
  let body;
  let bodySchema;
  if (content['application/json']) {
    bodySchema = content['application/json'].schema;
    header.push({ key: 'Content-Type', value: 'application/json' });
    body = {
      mode: 'raw',
      raw: JSON.stringify(sample(bodySchema, '', 0, overrides, method), null, 2),
      options: { raw: { language: 'json' } },
    };
  } else if (content['multipart/form-data']) {
    bodySchema = content['multipart/form-data'].schema;
    const resolved = merged(bodySchema);
    const required = new Set(resolved.required || []);
    body = {
      mode: 'formdata',
      formdata: Object.entries(resolved.properties || {}).map(([key, raw]) => {
        const def = merged(raw);
        const base = { key, disabled: !required.has(key), ...(def.description && { description: def.description }) };
        return def.format === 'binary'
          ? { ...base, type: 'file', src: [] }
          : { ...base, type: 'text', value: String(sample(def, key, 1, {}, method)) };
      }),
    };
  }

  const responses = Object.entries(operation.responses || {}).map(([status, r]) => `- \`${status}\` ${deref(r)?.description || ''}`.trim());
  const fields = bodySchema ? describeFields(bodySchema) : [];
  const description = [
    operation.description,
    fields.length ? `**Body fields**\n${fields.join('\n')}` : '',
    parameters.some((p) => p.in === 'query') ? '_Query parameters are listed in the Params tab; optional ones are switched off._' : '',
    responses.length ? `**Responses**\n${responses.join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  const isPublic = Array.isArray(operation.security) && operation.security.length === 0;
  return {
    name: operation.summary || `${method.toUpperCase()} ${apiPath}`,
    request: {
      method: method.toUpperCase(),
      ...(isPublic && { auth: { type: 'noauth' } }),
      header,
      ...(body && { body }),
      url,
      description,
    },
    response: [],
  };
};

// ── folders ───────────────────────────────────────────────────────────
const tagOrder = (spec.tags || []).map((t) => t.name);
const tagDescription = Object.fromEntries((spec.tags || []).map((t) => [t.name, t.description]));
const byTag = new Map();
let total = 0;

for (const [apiPath, pathItem] of Object.entries(spec.paths)) {
  for (const method of METHODS) {
    const operation = pathItem[method];
    if (!operation) continue;
    const tag = operation.tags?.[0] || 'Other';
    if (!byTag.has(tag)) byTag.set(tag, []);
    byTag.get(tag).push(buildRequest(method, apiPath, pathItem, operation));
    total += 1;
  }
}

const orderedTags = [...byTag.keys()].sort((a, b) => {
  const ia = tagOrder.indexOf(a);
  const ib = tagOrder.indexOf(b);
  return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib);
});

const topLevel = new Map();
for (const tag of orderedTags) {
  const [group, ...rest] = tag.split(' - ');
  if (!rest.length) {
    topLevel.set(tag, { name: tag, description: tagDescription[tag], item: byTag.get(tag) });
    continue;
  }
  if (!topLevel.has(group)) topLevel.set(group, { name: group, item: [] });
  topLevel.get(group).item.push({ name: rest.join(' - '), description: tagDescription[tag], item: byTag.get(tag) });
}

// ── collection ────────────────────────────────────────────────────────
const TEST_SCRIPT = [
  '// Saves the tokens returned by any login, OTP-verify or refresh response.',
  'try {',
  '  const body = pm.response.json();',
  '  const data = body && body.data;',
  "  if (data && data.accessToken) pm.collectionVariables.set('accessToken', data.accessToken);",
  "  if (data && data.refreshToken) pm.collectionVariables.set('refreshToken', data.refreshToken);",
  '} catch (e) { /* not a JSON response */ }',
  '',
  "pm.test('Not a server error', function () { pm.expect(pm.response.code).to.be.below(500); });",
];

const description = [
  spec.info.description,
  '## Getting started',
  '1. Pick the **EzeHub - Local** or **EzeHub - Production** environment (it sets `baseUrl` and `rootUrl`).',
  '2. Run **Auth > Login**. It signs in as a platform admin or a tenant user, and the tokens are saved automatically. Residents use **Auth > Resident**.',
  '3. Every other request sends `Authorization: Bearer {{accessToken}}`. Public endpoints send no token.',
  '4. When the access token expires, run **Auth > Refresh access token**.',
  'IDs in URLs and bodies are whole numbers. Replace the sample `1` with a real id.',
  'This collection is generated from the Swagger spec (`npm run postman:generate`).',
].join('\n\n');

const collection = {
  info: {
    _postman_id: stableId('ezehub-collection'),
    name: 'EzeHub API',
    description,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  event: [{ listen: 'test', script: { type: 'text/javascript', exec: TEST_SCRIPT } }],
  variable: [
    { key: 'baseUrl', value: `http://localhost:${config.port}/api/${config.apiVersion}` },
    { key: 'rootUrl', value: `http://localhost:${config.port}` },
    { key: 'accessToken', value: '' },
    { key: 'refreshToken', value: '' },
  ],
  item: [...topLevel.values()],
};

const environment = (name, baseUrl, rootUrl, credentials = {}) => ({
  id: stableId(name),
  name,
  values: [
    { key: 'baseUrl', value: baseUrl, type: 'default', enabled: true },
    { key: 'rootUrl', value: rootUrl, type: 'default', enabled: true },
    { key: 'loginEmail', value: credentials.email || '', type: 'default', enabled: true },
    { key: 'loginPassword', value: credentials.password || '', type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
});

mkdirSync(OUT_DIR, { recursive: true });
const write = (file, data) => writeFileSync(path.join(OUT_DIR, file), `${JSON.stringify(data, null, 2)}\n`);
write('EzeHub.postman_collection.json', collection);
// Local uses the seeded dev admin (see prisma/seed.js). Production is left blank: type your own credentials.
write('EzeHub.local.postman_environment.json', environment('EzeHub - Local', `http://localhost:${config.port}/api/${config.apiVersion}`, `http://localhost:${config.port}`, { email: 'admin@ezehub.com', password: 'Admin@123456' }));
write('EzeHub.production.postman_environment.json', environment('EzeHub - Production', `${PRODUCTION_URL}/api/${config.apiVersion}`, PRODUCTION_URL));

console.log(`Postman collection: ${total} requests in ${topLevel.size} top-level folders -> ${OUT_DIR}`);
process.exit(0);
