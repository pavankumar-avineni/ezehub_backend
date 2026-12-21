/**
 * Compares the routes Express really registers with the Swagger spec, in both directions.
 *
 *   npm run docs:check
 *
 * Exits with code 1 when a route is undocumented, when the spec documents a route that does not
 * exist, or when an operation is missing tags / a summary / responses / a declared path parameter.
 */
import app from '../src/app.js';
import apiRoutes from '../src/routes/index.js';
import spec from '../src/config/swagger.js';

const API_BASE = `/api/${process.env.API_VERSION || 'v1'}`;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

// Registered but unreachable by every kind of user, so they are intentionally not documented.
// The shared complaints router is also mounted under /resident (residents only), but these two
// handlers need a staff user, so residents always get 403.
const INTENTIONALLY_UNDOCUMENTED = new Set([
  'POST /resident/complaints/{id}/assign',
  'POST /resident/complaints/{id}/status',
]);

// "^\/complaints\/?(?=\/|$)" -> "/complaints"
const mountPath = (layer) => {
  if (layer.regexp.fast_slash) return '';
  return layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/')
    .replace(/\(\?:\(\[\^\/\]\+\?\)\)/g, '{param}');
};

const real = new Set();
const walk = (stack, prefix) => {
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const path = (prefix + (layer.route.path === '/' ? '' : layer.route.path)).replace(/:(\w+)/g, '{$1}');
        real.add(`${method.toUpperCase()} ${path || '/'}`);
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      walk(layer.handle.stack, prefix + mountPath(layer));
    }
  }
};

walk(apiRoutes.stack, ''); // everything under /api/v1
// Routes registered straight on the app (banner, health checks) live outside /api/v1.
for (const layer of app._router.stack) {
  if (!layer.route) continue;
  for (const method of Object.keys(layer.route.methods)) real.add(`${method.toUpperCase()} ${layer.route.path}`);
}
INTENTIONALLY_UNDOCUMENTED.forEach((key) => real.delete(key));

const documented = new Map();
for (const [path, item] of Object.entries(spec.paths || {})) {
  for (const method of METHODS) if (item[method]) documented.set(`${method.toUpperCase()} ${path}`, item[method]);
}

// "{id}" and "{buildingId}" are the same slot for matching purposes.
const slot = (key) => key.replace(/\{[^}]+\}/g, '{}');
const documentedSlots = new Set([...documented.keys()].map(slot));
const realSlots = new Set([...real].map(slot));

const undocumented = [...real].filter((key) => !documentedSlots.has(slot(key))).sort();
const phantom = [...documented.keys()].filter((key) => !realSlots.has(slot(key))).sort();

const incomplete = [];
for (const [key, operation] of documented) {
  const problems = [];
  if (!operation.tags?.length) problems.push('no tags');
  if (!operation.summary) problems.push('no summary');
  if (!operation.responses || !Object.keys(operation.responses).length) problems.push('no responses');
  const declared = new Set((operation.parameters || []).filter((p) => p.in === 'path').map((p) => p.name));
  for (const [, name] of key.split(' ')[1].matchAll(/\{(\w+)\}/g)) {
    if (!declared.has(name)) problems.push(`path parameter {${name}} not declared`);
  }
  if (problems.length) incomplete.push(`${key}: ${problems.join(', ')}`);
}

console.log(`Routes in code: ${real.size}   Operations documented: ${documented.size}`);
const report = (title, items) => {
  console.log(`\n${title}: ${items.length}`);
  items.forEach((item) => console.log(`  - ${item}`));
};
report('In code but not in Swagger', undocumented);
report('In Swagger but not in code', phantom);
report('Incomplete operations', incomplete);

const failed = undocumented.length + phantom.length + incomplete.length > 0;
console.log(failed ? '\nFAILED' : '\nOK: Swagger matches the routes.');
process.exit(failed ? 1 : 0);
