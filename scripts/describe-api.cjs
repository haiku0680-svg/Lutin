// Interroge la spécification OpenAPI du serveur OpenCode (docs/api/openapi-2.4.2.json) et
// affiche des schémas en pseudo-TypeScript compact. Pratique pour vérifier un type sans
// lire 500 ko de JSON.
//
//   node scripts/describe-api.cjs --list                    toutes les routes
//   node scripts/describe-api.cjs session.prompt fs.list    requête et réponse d'opérations
//   node scripts/describe-api.cjs schema:Session.Info       un schéma nommé
//   node scripts/describe-api.cjs --depth 3 session.diff    profondeur de résolution des $ref (défaut 2)
//   node scripts/describe-api.cjs --grep pty                routes et schémas contenant « pty »
const fs = require('node:fs');
const path = require('node:path');

const specPath = path.join(__dirname, '..', 'docs', 'api', 'openapi-2.4.2.json');
let raw = fs.readFileSync(specPath, 'utf8');
if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
const spec = JSON.parse(raw);
const schemas = (spec.components || {}).schemas || {};

const argv = process.argv.slice(2);
let maxDepth = 2;
const depthFlag = argv.indexOf('--depth');
if (depthFlag !== -1) {
  maxDepth = Number(argv[depthFlag + 1]);
  argv.splice(depthFlag, 2);
}

const operations = {};
for (const [route, item] of Object.entries(spec.paths || {})) {
  for (const [method, op] of Object.entries(item)) {
    if (op && op.operationId) operations[op.operationId] = { route, method: method.toUpperCase(), op };
  }
}

function format(schema, depth, seen) {
  if (!schema) return 'unknown';
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop();
    if (depth <= 0 || seen.has(name)) return name;
    const next = new Set(seen);
    next.add(name);
    return `${name}=${format(schemas[name], depth - 1, next)}`;
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join('|');
  for (const key of ['anyOf', 'oneOf']) {
    if (schema[key]) return `(${schema[key].map((item) => format(item, depth, seen)).join(' | ')})`;
  }
  if (schema.allOf) return schema.allOf.map((item) => format(item, depth, seen)).join(' & ');
  if (schema.type === 'array') return `${format(schema.items, depth, seen)}[]`;
  if (schema.type === 'object' || schema.properties) {
    const required = new Set(schema.required || []);
    const props = Object.entries(schema.properties || {}).map(
      ([key, value]) => `${key}${required.has(key) ? '' : '?'}: ${format(value, depth, seen)}`,
    );
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      props.push(`[k]: ${format(schema.additionalProperties, depth, seen)}`);
    }
    return `{ ${props.join('; ')} }`;
  }
  if (Array.isArray(schema.type)) return schema.type.join('|');
  return schema.type || 'unknown';
}

function listRoutes(filter) {
  for (const [id, { route, method, op }] of Object.entries(operations)) {
    const line = `${method.padEnd(6)} ${route.padEnd(58)} ${id}`;
    if (filter && !line.toLowerCase().includes(filter)) continue;
    const sse = JSON.stringify(op.responses || {}).includes('event-stream') ? '  [SSE]' : '';
    console.log(line + sse);
  }
}

if (argv.length === 0 || argv[0] === '--list') {
  listRoutes();
  process.exit(0);
}

if (argv[0] === '--grep') {
  const needle = String(argv[1] || '').toLowerCase();
  console.log('# routes');
  listRoutes(needle);
  console.log('\n# schémas');
  console.log(Object.keys(schemas).filter((name) => name.toLowerCase().includes(needle)).join('\n'));
  process.exit(0);
}

for (const target of argv) {
  if (target.startsWith('schema:')) {
    const name = target.slice(7);
    if (!schemas[name]) {
      console.log(`\n### schema ${name} : INTROUVABLE`);
      continue;
    }
    console.log(`\n### schema ${name}\n${format(schemas[name], maxDepth, new Set([name]))}`);
    continue;
  }
  const hit = operations[target];
  if (!hit) {
    console.log(`\n### ${target} : INTROUVABLE (essayez --grep)`);
    continue;
  }
  console.log(`\n### ${target} : ${hit.method} ${hit.route}`);
  const description = `${hit.op.summary || ''} — ${hit.op.description || ''}`;
  console.log(`  ${description}`);
  for (const param of hit.op.parameters || []) {
    const note = param.description ? `  // ${param.description}` : '';
    console.log(`  param ${param.in} ${param.name}${param.required ? '' : '?'}: ${format(param.schema, 1, new Set())}${note}`);
  }
  const body = hit.op.requestBody && hit.op.requestBody.content;
  for (const [contentType, value] of Object.entries(body || {})) {
    console.log(`  body ${contentType}: ${format(value.schema, maxDepth, new Set())}`);
  }
  for (const [code, response] of Object.entries(hit.op.responses || {})) {
    if (!code.startsWith('2')) continue;
    if (!response.content) {
      console.log(`  ${code}: (vide)`);
      continue;
    }
    for (const [contentType, value] of Object.entries(response.content)) {
      console.log(`  ${code} ${contentType}: ${format(value.schema, maxDepth, new Set())}`);
    }
  }
}
