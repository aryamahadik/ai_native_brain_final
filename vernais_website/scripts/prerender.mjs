#!/usr/bin/env node
/**
 * Prerender every route to static HTML, and emit robots.txt + sitemap.xml.
 *
 * THE PROBLEM THIS SOLVES. `vite build` produced exactly ONE index.html. Every one of the 23 routes
 * was served that same shell: same <title>, same description, no canonical, and an empty <div
 * id="root">. The real title and content only appeared after React ran. That is fine for a browser
 * and bad for everything else:
 *
 *   · Social and chat unfurlers (Slack, LinkedIn, X, WhatsApp, iMessage) do not execute JavaScript.
 *     Every link anyone shared showed the HOME PAGE's title and description, whichever page it was.
 *   · og:image was a RELATIVE path, which Open Graph does not resolve — so the card had no image
 *     at all, on any surface.
 *   · AI crawlers largely fetch raw HTML. An empty <div id="root"> is nothing to cite.
 *   · Googlebot does render JS, but on a second pass from a queue, and a JS-injected <title> is
 *     strictly worse than one that is simply there.
 *
 * HOW. The site is a static React SPA, so it can be rendered at BUILD time with react-dom/server and
 * the output written per route — no server, no Node in production, nothing for Caddy to do but serve
 * files. Each page gets its own <title>, description, canonical, Open Graph and JSON-LD, plus its
 * fully rendered content.
 *
 * `main.tsx` then HYDRATES that markup instead of replacing it, so there is no flash and no double
 * render. If prerendering is ever skipped, the shell still works exactly as before — the client is
 * written to handle both.
 *
 * Run: npm run prerender   (wired into `npm run build`, after `vite build`)
 */
import { build } from 'esbuild';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cssHrefs, jsHrefs, routeModules } from './page-css.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const TMP = join(ROOT, '.prerender-tmp');

const log = (...a) => console.log('  ', ...a);

/** Escape a string for use inside an HTML attribute or text node. */
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Bundle the app for Node so we can render it. esbuild, not vite, because we need a plain CommonJS-
 * free ESM bundle we can import once and call repeatedly — and because vite's SSR build would want
 * configuration this site does not otherwise need.
 */
async function bundleForRender() {
  mkdirSync(TMP, { recursive: true });
  const entry = join(TMP, 'entry.jsx');
  writeFileSync(
    entry,
    `
import { renderToString } from 'react-dom/server';
import { BrowserRouter } from '@/lib/router';
import { concreteRoutes, routeMeta, matchPage } from '@/lib/routeMeta';
import { NotFoundPage } from '@/pages/registry';
import App from '@/app/App';
import * as seo from '@/lib/seo';

export { concreteRoutes, routeMeta, matchPage, seo };

/** The same 404 the router shows for an unmatched URL (\`path="*"\`), rendered to a real file. */
export async function renderNotFound() {
  await NotFoundPage.load();
  return renderToString(<BrowserRouter location="/404"><App /></BrowserRouter>);
}

/**
 * Render one concrete URL.
 *
 * THREE things here are load-bearing:
 *
 * 1. The page module is AWAITED first. renderToString does not resolve React.lazy, so rendering the
 *    route tree directly emits the Suspense fallback — identical 1KB output for every page, which is
 *    what happened before \`load()\` existed. \`load()\` also primes the registry's synchronous path,
 *    so <Suspense> below does not suspend and the real markup is what gets rendered.
 * 2. It renders through the real <Routes>/<Route>, not the component on its own. A parameterised
 *    route needs its params, and \`useParams\` is fed by the context <Routes> provides. Rendering
 *    <DocsPage/> bare gives it no \`section\`, so it falls back to the FIRST section and all eight
 *    docs URLs prerender as identical copies of "Start here" — duplicate content across the
 *    densest pages on the site, which is worse than not prerendering them at all.
 * 3. It renders THE SAME TREE THE BROWSER RENDERS — <App />, not a hand-built <Routes> — because
 *    hydration compares trees, not just DOM. This file used to render <Routes> directly, so the
 *    server output contained no <Suspense> boundary while the client's <AppRoutes> has one; React
 *    could not find that boundary's markers in the served HTML, called it a mismatch (error #418)
 *    and REGENERATED the whole page on the client. The DOM it produced was byte-identical, so the
 *    only visible symptom was the page rebuilding itself and replaying its entry animations — the
 *    "it loads twice" flash, with the component stack pointing at Suspense. Any divergence between
 *    what this renders and what main.tsx hydrates costs the entire benefit of prerendering, so keep
 *    them the same component.
 */
export async function renderRoute(path) {
  const hit = matchPage(path);
  if (!hit) return '';
  if (typeof hit.page.Component.load === 'function') await hit.page.Component.load();
  return renderToString(<BrowserRouter location={path}><App /></BrowserRouter>);
}
`,
  );
  const outfile = join(TMP, 'app.mjs');
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    jsx: 'automatic',
    alias: { '@': join(ROOT, 'src') },
    // React itself stays external so the prerender uses the SAME copy the app was built against.
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
    // The 18 raw-markup pages import their HTML with `?raw`; esbuild has no such suffix, so the
    // loader map is what makes those imports resolve to their text.
    loader: {
      '.html': 'text',
      '.css': 'empty',
      '.png': 'dataurl',
      '.jpg': 'dataurl',
      '.jpeg': 'dataurl',
      '.webp': 'dataurl',
      '.svg': 'text',
    },
    define: {
      'import.meta.env': JSON.stringify({
        MODE: 'production',
        PROD: true,
        DEV: false,
        SSR: true,
        BASE_URL: '/',
      }),
    },
    logLevel: 'error',
  });
  return import(pathToFileURL(outfile).href);
}

function headFor(meta, seo) {
  // The CANONICAL url, which is usually this page's own — but not always (/docs/start serves the
  // same bytes as /docs). og:url follows it, so a share of either URL resolves to one page.
  const url = seo.absoluteUrl(meta.canonical);
  const { title, description } = meta;
  const tags = [
    // A page kept out of the index says so in the SERVED html, not only after React hydrates —
    // most crawlers never run the JS that would otherwise add it.
    ...(meta.indexable ? [] : ['<meta name="robots" content="noindex" />']),
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    // CANONICAL. The site answers on both vernais.com and www.vernais.com; without this the two
    // hostnames are two copies of every page and the ranking signals split between them.
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:site_name" content="${esc(seo.SITE_NAME)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:image" content="${esc(seo.SOCIAL_CARD)}" />`,
    `<meta property="og:image:width" content="${seo.SOCIAL_CARD_WIDTH}" />`,
    `<meta property="og:image:height" content="${seo.SOCIAL_CARD_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${esc(seo.SOCIAL_CARD_ALT)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
    `<meta name="twitter:image" content="${esc(seo.SOCIAL_CARD)}" />`,
  ];
  return { title, description, url, tags };
}

/**
 * Insert `value` in place of `find`, treating `value` as LITERAL TEXT.
 *
 * `String.replace` interprets `$&`, `` $` ``, `$'` and `$1` inside the REPLACEMENT — so a page whose
 * rendered markup or meta description happened to contain one of those sequences would silently
 * corrupt its own output. A replacer FUNCTION is exempt from that substitution. Nothing on the site
 * contains such a sequence today, which is precisely why this would be found the hard way.
 */
function put(html, find, value) {
  return html.replace(find, () => value);
}

function buildPage(shell, meta, body, seo, css = [], js = []) {
  const { tags } = headFor(meta, seo);
  let html = shell;

  /* LIFT REACT'S OWN <link> TAGS OUT OF THE BODY.
     React 19 emits a `<link rel="preload" as="image">` for every <img> it renders. With
     `renderToPipeableStream` those go to the head; `renderToString` has no head to write to, so they
     come back at the top of the body string instead — and on the CLIENT React hoists them into
     <head>. The two DOMs therefore differ at the first child of #root, which is a hydration mismatch
     (React error #418), and its documented consequence is that the tree is REGENERATED on the client:
     the prerendered page is discarded and rebuilt. It fired on all 28 pages.
     The head is where they belong anyway — a preload found at the top of the document starts the
     image sooner than one discovered mid-body. No page markup contains a <link>, so this only ever
     moves tags React itself produced. */
  const lifted = [];
  body = body.replace(/<link\b[^>]*?\/?>/gi, (tag) => {
    if (!lifted.includes(tag)) lifted.push(tag);
    return '';
  });

  // Drop the shell's own title/description/og so there is exactly ONE of each — a crawler reading
  // two <title> tags uses the first, which would be the generic one.
  // `\/?>` and not `\/>`: a plain `<meta ...>` is valid HTML, and against the stricter pattern the
  // lazy `[\s\S]*?` would run PAST it to the next self-closed tag and delete that one too.
  html = html.replace(/\n?\s*<title>[\s\S]*?<\/title>/i, '');
  html = html.replace(/\n?\s*<meta\s+name="description"[^>]*?\/?>/i, '');
  html = html.replace(/\n?\s*<meta\s+(?:property|name)="(?:og|twitter):[^"]*"[^>]*?\/?>/gi, '');

  // The Organization / WebSite graph goes on the HOME PAGE ONLY. Google's Organization documentation
  // asks for it on the home page or a single about page — repeating an identical entity block on
  // every route adds no signal and invites Google to reconcile 19 copies of the same thing. The
  // breadcrumb is genuinely per-page, so that one is emitted everywhere below the root.
  // A page that should not be indexed should not be publishing a breadcrumb into the index either.
  // Built from the CANONICAL, not the path: on /docs/start the canonical says the content lives at
  // /docs, and a breadcrumb naming /docs/start in the same head would contradict it.
  const crumb = meta.indexable ? seo.breadcrumbJsonLd(meta.canonical, meta.label) : null;
  const jsonLd = [
    meta.path === '/' ? `<script type="application/ld+json">${seo.siteJsonLd()}</script>` : null,
    // `data-route-ld` is the HANDLE RouteHead takes over on a client navigation. Without it, hydration
    // appends its own breadcrumb beside this one and the page carries two — this one describing
    // wherever the visitor first landed. The Organization/WebSite graph deliberately has NO handle:
    // it is site-wide, correct on every route, and nothing should rewrite it.
    crumb ? `<script type="application/ld+json" data-route-ld>${crumb}</script>` : null,
  ]
    .filter(Boolean)
    .join('\n    ');

  // AFTER the shell's shared sheet, so page rules still win the cascade. Skipped if the shell
  // already links it — a duplicate <link> is harmless but says the wrong thing about intent.
  const sheets = css
    .filter((href) => !shell.includes(`/${href}"`))
    .map((href) => `<link rel="stylesheet" crossorigin href="/${esc(href)}" />`)
    .join('\n    ');

  // The page's own JS chunk. Same skip rule as the sheets: whatever the shell already declares is
  // already discoverable, and a second tag for it would only say the wrong thing about intent.
  const preloadJs = js
    .filter((href) => !shell.includes(`/${href}"`))
    .map((href) => `<link rel="modulepreload" crossorigin href="/${esc(href)}" />`)
    .join('\n    ');

  const head = [tags.join('\n    '), lifted.join('\n    '), sheets, preloadJs, jsonLd]
    .filter(Boolean)
    .join('\n    ');
  html = put(html, '</head>', `  ${head}\n  </head>`);
  html = put(html, '<div id="root"></div>', `<div id="root">${body}</div>`);
  return html;
}

/**
 * When did this route's content last actually change?
 *
 * Derived from the modification time of the page's own source files, NOT from the build clock. A
 * sitemap that stamps every URL with today's date on every deploy is telling the crawler that all
 * 19 pages changed — which is false, and Google discounts `lastmod` from sites that do it, taking
 * the honest signal down with the dishonest one. Falls back to the build date only when no source
 * file can be located, which is the one case where we genuinely do not know.
 */
function lastmodFor(path, srcIndex) {
  // A docs section's content is one specific markup file, so it can be dated exactly — and it must
  // be, or all eight sections share /docs' date and the per-section signal is lost.
  const section = /^\/docs\/(.+)$/.exec(path)?.[1];
  // ANCHORED TO THE PAGE'S OWN DIRECTORY, not a bare substring. A loose `includes(key)` matched every
  // file in the tree for the route `/pages` — because every source file's path contains "/pages/" —
  // so that one URL was stamped with the newest mtime anywhere in the project and re-dated on any
  // edit at all. A lastmod is a factual claim about one page; a wrong one poisons the honest ones,
  // since Google discounts the whole signal from a site that stamps everything.
  const prefix = section
    ? `/src/pages/docs/sections/${section}.markup`
    : path === '/'
      ? '/src/pages/home/'
      : `/src/pages/${path.replace(/^\//, '').replace(/\//g, '-')}/`;
  const hits = srcIndex.filter((f) => f.dir.startsWith(prefix));
  if (!hits.length) return null;
  return new Date(Math.max(...hits.map((f) => f.mtime))).toISOString().slice(0, 10);
}

function indexSources() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(tsx?|html|css)$/.test(e.name)) {
        out.push({ dir: full.replace(ROOT, ''), mtime: statSync(full).mtimeMs });
      }
    }
  };
  walk(join(ROOT, 'src', 'pages'));
  return out;
}

function sitemap(routes, routeMeta, seo) {
  const srcIndex = indexSources();
  const buildDate = new Date().toISOString().slice(0, 10);
  const urls = routes
    // Indexable AND the owner of its own content: a URL that canonicalises elsewhere does not belong
    // in the sitemap, because a sitemap entry is a request to index THAT url.
    .filter((path) => {
      const m = routeMeta(path);
      return m.indexable && m.canonical === path;
    })
    .map((path) => {
      const lastmod = lastmodFor(path, srcIndex) ?? buildDate;
      // <loc> and <lastmod> ONLY. Google has said for years that it ignores `changefreq` and
      // `priority`; emitting them is noise that implies a control we do not have.
      return [
        '  <url>',
        `    <loc>${esc(seo.absoluteUrl(path))}</loc>`,
        `    <lastmod>${lastmod}</lastmod>`,
        '  </url>',
      ].join('\n');
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function robots(seo) {
  return [
    '# Every crawler is welcome; there is nothing private on this site.',
    'User-agent: *',
    'Allow: /',
    '',
    '# Declared here as well as in Search Console, because that is where crawlers look first.',
    `Sitemap: ${seo.SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}

async function main() {
  if (!existsSync(join(DIST, 'index.html'))) {
    console.error('prerender: dist/index.html is missing — run `vite build` first.');
    process.exit(1);
  }
  const shell = readFileSync(join(DIST, 'index.html'), 'utf8');

  // THE SHELL MUST BE THE ONE VITE JUST WROTE. Running this twice without a `vite build` in between
  // reads an ALREADY-PRERENDERED index.html as the template: `<div id="root"></div>` no longer
  // matches, so no body is injected and every route ships the HOME PAGE's markup, under two
  // conflicting <link rel="canonical"> tags — silently, with a success exit code. `npm run prerender`
  // is a real script, so this is one command away. Refuse rather than corrupt.
  if (!shell.includes('<div id="root"></div>') || /rel="canonical"/i.test(shell)) {
    console.error(
      'prerender: dist/index.html is already prerendered, so it cannot be used as the template.\n' +
        '           Run `npm run build` (which does `vite build` first), not `npm run prerender`.',
    );
    process.exit(1);
  }

  const manifestPath = join(DIST, '.vite', 'manifest.json');
  if (!existsSync(manifestPath)) {
    console.error(
      'prerender: dist/.vite/manifest.json is missing — set `build.manifest: true` in vite.config.ts.\n' +
        '           Without it a page cannot be told which stylesheet is its own.',
    );
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  const app = await bundleForRender();
  const { concreteRoutes, routeMeta, matchPage, seo, renderRoute, renderNotFound } = app;
  const routes = concreteRoutes();
  const modules = routeModules(manifest, ROOT);
  const moduleFor = (path) => {
    const pattern = matchPage(path)?.page.path;
    const key = pattern ? modules.get(pattern) : null;
    if (!key) {
      throw new Error(
        `prerender: cannot resolve the stylesheet for ${path} (route pattern ${pattern ?? 'none'}).\n` +
          `           It would ship styled only by the shared sheet — an unstyled flash on first paint.`,
      );
    }
    return key;
  };
  const cssFor = (path) => [...new Set(cssHrefs(moduleFor(path), manifest))];
  const jsFor = (path) => [...new Set(jsHrefs(moduleFor(path), manifest))];

  console.log(`\nprerendering ${routes.length} routes\n`);
  let written = 0;
  let empty = 0;

  /* RENDER EVERYTHING FIRST, WRITE NOTHING YET. Caddy no longer falls back to the SPA shell, so a
     route with no file is a hard 404 for real visitors. If this aborted halfway through writing, the
     deploy would stop (set -euo pipefail) with dist/ already half-replaced — the site left serving
     404s on whatever had not been reached yet. Holding ~3 MB of HTML in memory buys an all-or-nothing
     write. */
  const pages = [];
  for (const path of routes) {
    const meta = routeMeta(path);
    let body = '';
    try {
      body = await renderRoute(path);
    } catch (err) {
      // A page that cannot render server-side still gets its head — the metadata is most of the
      // value, and shipping a broken page would be worse than shipping a shell.
      log(`head   ${path}  (render failed: ${String(err.message).slice(0, 60)})`);
    }
    if (!body) empty += 1;
    pages.push({
      path,
      meta,
      body,
      html: buildPage(shell, meta, body, seo, cssFor(path), jsFor(path)),
    });
  }

  if (empty > pages.length / 2) {
    console.error(
      `prerender: ${empty} of ${pages.length} pages rendered empty — refusing to write. dist/ is unchanged.`,
    );
    process.exit(1);
  }

  for (const { path, meta, body, html } of pages) {
    const outDir = path === '/' ? DIST : join(DIST, path);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'index.html'), html);
    written += 1;
    log(
      `${body ? 'render' : 'head  '} ${path.padEnd(26)} ${String(body.length).padStart(7)} chars${meta.indexable ? '' : '  (noindex)'}`,
    );
  }

  // THE 404 PAGE. Every real URL is now a file on disk, so Caddy can answer an unknown one with a
  // genuine 404 status instead of falling back to the SPA shell with a 200. That fallback is what
  // Google calls a soft 404: every typo'd or stale link anyone ever publishes became an indexable
  // 200-status copy of the home page, and crawl budget was spent on an unlimited supply of them.
  // The body is the SAME NotFoundPage the router renders for `path="*"`, so a visitor sees one
  // consistent page whether they arrived cold or clicked a dead link in-app. The head carries
  // noindex and NO canonical or og:url — a canonical here would nominate a real page as the
  // duplicate-target of every broken URL on the site.
  const nf = routeMeta('/__not_found__');
  let nfBody = '';
  try {
    nfBody = await renderNotFound();
  } catch (err) {
    log(`404    render failed: ${String(err.message).slice(0, 60)}`);
  }
  const nfKey = 'src/pages/not-found/NotFoundPage.tsx';
  const nfCss = [...new Set(cssHrefs(nfKey, manifest))];
  const nfJs = [...new Set(jsHrefs(nfKey, manifest))];
  const nfHtml = buildPage(shell, nf, nfBody, seo, nfCss, nfJs)
    .replace(/\n?\s*<link rel="canonical"[^>]*\/>/i, '')
    .replace(/\n?\s*<meta property="og:url"[^>]*\/>/i, '');
  writeFileSync(join(DIST, '404.html'), nfHtml);
  log(`404    /404.html${' '.repeat(19)}${String(nfBody.length).padStart(7)} chars  (noindex)`);

  writeFileSync(join(DIST, 'sitemap.xml'), sitemap(routes, routeMeta, seo));
  writeFileSync(join(DIST, 'robots.txt'), robots(seo));
  rmSync(TMP, { recursive: true, force: true });

  console.log(
    `\n  ${written} pages written, ${empty} without content, + sitemap.xml + robots.txt\n`,
  );
}

main().catch((err) => {
  rmSync(TMP, { recursive: true, force: true });
  console.error('prerender failed:', err);
  process.exit(1);
});
