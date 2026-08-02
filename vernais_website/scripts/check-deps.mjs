#!/usr/bin/env node
/**
 * Every package the build imports must be DECLARED in package.json.
 *
 * WHY THIS EXISTS. Twice in one day a deploy broke on a package that was never declared and only
 * resolved locally by accident:
 *
 *   · `esbuild` — imported by scripts/prerender.mjs, present only as a nested child of vite. Vite is
 *     migrating to Rolldown, which drops esbuild; the day that lands, the site build dies.
 *   · `@types/node` — needed by the test files' `node:fs` imports. npm hoisted it to the project root
 *     on macOS and placed it somewhere TypeScript does not look on the Ubuntu server, so `tsc
 *     --noEmit` failed there and passed here, and the deploy aborted mid-flight.
 *
 * Both are the same bug: the build borrowing something from the shape of one machine's node_modules.
 * A DIRECT dependency is always installed at the project root, so declaring it makes the layout
 * irrelevant. This check fails the build locally instead of on the server.
 *
 * Run: npm run check:deps   (wired into `npm run verify`, before the build)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const declared = new Set([
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
]);

/** Node's own modules are always available and are never package.json entries. */
const BUILTIN = /^node:/;
/** The project's own alias, resolved by vite/tsconfig `paths`, not by node_modules. */
const ALIAS = /^@\//;
const RELATIVE = /^[./]/;

const SCAN = [
  { dir: join(ROOT, 'src'), exts: ['.ts', '.tsx'], needsNodeTypes: true },
  { dir: join(ROOT, 'scripts'), exts: ['.mjs', '.js'], needsNodeTypes: false },
];

function walk(dir, exts, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walk(full, exts, out);
    else if (exts.includes(extname(e.name))) out.push(full);
  }
  return out;
}

/**
 * Package name from an import specifier: `react-dom/server` → `react-dom`,
 * `@testing-library/react/pure` → `@testing-library/react`. A vite query suffix (`?raw`) only ever
 * appears on a relative path, which is filtered out before this runs.
 */
function packageOf(spec) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const IMPORT_RX =
  /(?:^|[\s;{(])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;{(=])import\s*\(\s*['"]([^'"]+)['"]|(?:^|[\s;{(=])require\s*\(\s*['"]([^'"]+)['"]/g;

const missing = new Map();
let sawNodeBuiltinInTs = false;

for (const { dir, exts, needsNodeTypes } of SCAN) {
  let files;
  try {
    files = walk(dir, exts);
  } catch {
    continue; // an optional directory
  }
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(IMPORT_RX)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec) continue;
      if (BUILTIN.test(spec)) {
        if (needsNodeTypes) sawNodeBuiltinInTs = true;
        continue;
      }
      if (RELATIVE.test(spec) || ALIAS.test(spec)) continue;
      const name = packageOf(spec);
      if (declared.has(name)) continue;
      if (!missing.has(name)) missing.set(name, []);
      missing.get(name).push(`${file.replace(ROOT, '.')}  (${spec})`);
    }
  }
}

// A TypeScript file importing `node:fs` compiles only if @types/node is resolvable. It is normally
// dragged in by vite/vitest, and where npm chooses to put it decides whether `tsc` finds it.
if (sawNodeBuiltinInTs && !declared.has('@types/node')) {
  missing.set('@types/node', [
    'TypeScript sources import `node:*`, which needs @types/node to typecheck',
  ]);
}

if (missing.size) {
  console.error('\ncheck:deps — these are imported but NOT declared in package.json:\n');
  for (const [name, where] of missing) {
    console.error(`  ${name}`);
    for (const w of where.slice(0, 4)) console.error(`      ${w}`);
  }
  console.error(
    '\nThey may resolve on this machine by hoisting and be absent on another, which is a deploy\n' +
      'that fails only in production. Add each to dependencies or devDependencies.\n',
  );
  process.exit(1);
}

console.log(`check:deps — every import is declared (${declared.size} packages).`);
