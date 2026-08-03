/**
 * Which stylesheet belongs to which route — shared by the prerenderer and the test that guards it.
 *
 * THE UNSTYLED FLASH. Vite splits CSS per route: the shell links only the 1.8 KB shared sheet, and
 * each page's own stylesheet (HomePage's is 152 KB) rides with its lazily-imported JS chunk. That was
 * invisible while the served HTML was an empty <div> — there was no content to paint unstyled. Once
 * the full markup shipped, the browser painted it with the shared sheet alone and restyled a moment
 * later when the JS arrived. Naming the page's own sheet in its <head> makes the first paint correct.
 *
 * Deliberately NOT `cssCodeSplit: false`: that merges all 21 sheets into one 105 KB gzipped
 * render-blocking file on every page — measured, and a worse trade than the flash it removes.
 *
 * This lives in its own module so the test computes the expectation the SAME way the build does. The
 * first version of that test asserted only "some non-index stylesheet is linked", which a shared
 * chunk's sheet satisfied — it stayed green with a page's own CSS deleted.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every stylesheet a module needs at first paint: its own, plus those of the chunks it STATICALLY
 * imports (PageShell and friends). Dynamic imports are not followed — those load later by design.
 */
export function cssHrefs(moduleKey, manifest, seen = new Set()) {
  const entry = manifest[moduleKey];
  if (!entry || seen.has(moduleKey)) return [];
  seen.add(moduleKey);
  const out = [...(entry.css ?? [])];
  for (const imp of entry.imports ?? []) out.push(...cssHrefs(imp, manifest, seen));
  return out;
}

/**
 * Every JS chunk a module needs to RUN: its own file, plus those of the chunks it statically imports.
 * Same walk as `cssHrefs`, for the same reason in the other direction — the page's chunk is a dynamic
 * import, so vite puts no `modulepreload` for it in the shell, and the browser cannot discover it until
 * the entry bundle has parsed and asked for it. Hydration now waits for that chunk (see src/main.tsx),
 * so declaring it in the head is what keeps the wait short: it downloads alongside the entry instead
 * of after it. Dynamic imports are not followed — those load later by design.
 */
export function jsHrefs(moduleKey, manifest, seen = new Set()) {
  const entry = manifest[moduleKey];
  if (!entry || seen.has(moduleKey)) return [];
  seen.add(moduleKey);
  const out = entry.file ? [entry.file] : [];
  for (const imp of entry.imports ?? []) out.push(...jsHrefs(imp, manifest, seen));
  return out;
}

/**
 * route pattern → page module, read out of the registry SOURCE.
 *
 * The `import('./home/HomePage')` literal in registry.ts is the same string vite reads to name the
 * chunk, so taking it from there means one source of truth and nothing to keep in sync. A second copy
 * of the path in the registry would be one rename away from being silently wrong.
 */
export function routeModules(manifest, root) {
  // COMMENTS FIRST. `/team` is a real PageDef sitting inside a `/* … */` block — a page taken down
  // but kept for later — and reading it raw made the build demand a stylesheet for a route that does
  // not exist. Block comments go, then any line that is entirely a `//` comment (tested after leading
  // whitespace, so a 'https://…' inside a string is never mistaken for one).
  const src = readFileSync(join(root, 'src', 'pages', 'registry.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');

  const marks = [...src.matchAll(/path:\s*'([^']+)'/g)];
  const map = new Map();
  for (let i = 0; i < marks.length; i += 1) {
    const from = marks[i].index;
    const to = i + 1 < marks.length ? marks[i + 1].index : src.length;
    const imp = /import\(\s*'([^']+)'\s*\)/.exec(src.slice(from, to));
    if (!imp) continue;
    const rel = imp[1].replace(/^\.\//, '');
    const key = [`src/pages/${rel}.tsx`, `src/pages/${rel}.ts`].find((k) => manifest[k]);
    // Not fatal here: only a route that is actually SERVED needs its stylesheet resolved, and the
    // caller checks that where the real route list is known.
    if (key) map.set(marks[i][1], key);
  }
  return map;
}
