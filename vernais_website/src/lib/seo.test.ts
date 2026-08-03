import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { concreteRoutes, routeMeta, matchPage } from '@/lib/routeMeta';
import { cssHrefs, routeModules } from '../../scripts/page-css.mjs';
import {
  SITE_ORIGIN,
  absoluteUrl,
  siteJsonLd,
  breadcrumbJsonLd,
  SOCIAL_CARD,
  SOCIAL_CARD_WIDTH,
  SOCIAL_CARD_HEIGHT,
} from '@/lib/seo';

/**
 * Guards the SEO output against silent rot.
 *
 * The site is prerendered at build time (scripts/prerender.mjs) because no major AI crawler and no
 * social unfurler executes JavaScript — before that, every shared link showed the home page's title
 * and the social card had no image at all. None of that fails loudly if it breaks: the site keeps
 * working perfectly in a browser while crawlers quietly go back to reading an empty <div>. These
 * checks read the BUILT files, so they only pass when the pipeline really produced them.
 */
const DIST = join(process.cwd(), 'dist');
const built = existsSync(join(DIST, 'index.html'));
const read = (p: string) => readFileSync(join(DIST, p), 'utf8');
/** Every URL the build writes a file for — including the parameterised docs sections. */
const routes = concreteRoutes();
const fileFor = (path: string) =>
  path === '/' ? 'index.html' : `${path.replace(/^\//, '')}/index.html`;

describe('seo helpers', () => {
  it('builds absolute URLs on the canonical origin', () => {
    expect(absoluteUrl('/')).toBe(`${SITE_ORIGIN}/`);
    expect(absoluteUrl('/pricing')).toBe(`${SITE_ORIGIN}/pricing`);
    expect(absoluteUrl('pricing')).toBe(`${SITE_ORIGIN}/pricing`);
  });

  it('the social card is an absolute URL — Open Graph ignores relative ones', () => {
    expect(SOCIAL_CARD.startsWith('https://')).toBe(true);
  });

  it('declares the social card dimensions the file actually has', () => {
    // Declared dimensions let an unfurler lay the card out before downloading 1.2 MB. Declaring the
    // WRONG ones is worse than declaring none, so they are read from the PNG header, not trusted.
    const png = readFileSync(join(process.cwd(), 'public/assets/og/social-card.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(SOCIAL_CARD_WIDTH);
    expect(png.readUInt32BE(20)).toBe(SOCIAL_CARD_HEIGHT);
  });

  it('the site graph is valid JSON with linked @ids', () => {
    const g = JSON.parse(siteJsonLd());
    const types = g['@graph'].map((n: { '@type': string }) => n['@type']);
    expect(types).toContain('Organization');
    expect(types).toContain('WebSite');
    const site = g['@graph'].find((n: { '@type': string }) => n['@type'] === 'WebSite');
    const org = g['@graph'].find((n: { '@type': string }) => n['@type'] === 'Organization');
    expect(site.publisher['@id']).toBe(org['@id']);
  });

  it('claims the names people type instead of the French commune', () => {
    const g = JSON.parse(siteJsonLd());
    const org = g['@graph'].find((n: { '@type': string }) => n['@type'] === 'Organization');
    expect(org.alternateName).toContain('Vernais by Atmosphor');
    expect(org.description.length).toBeGreaterThan(50);
  });

  it('does NOT emit retired or unearnable markup', () => {
    const raw = siteJsonLd();
    // The sitelinks search box was retired — SearchAction can no longer render anything.
    expect(raw).not.toContain('SearchAction');
    expect(raw).not.toContain('potentialAction');
    // SoftwareApplication's rich result needs offers or an aggregateRating we do not honestly have.
    expect(raw).not.toContain('SoftwareApplication');
    expect(raw).not.toContain('aggregateRating');
  });

  it('emits a breadcrumb for interior pages only', () => {
    expect(breadcrumbJsonLd('/', 'Home')).toBeNull();
    const b = JSON.parse(breadcrumbJsonLd('/pricing', 'Pricing')!);
    expect(b['@type']).toBe('BreadcrumbList');
    expect(b.itemListElement[1].item).toBe(`${SITE_ORIGIN}/pricing`);
  });
});

describe.skipIf(!built)('the built output', () => {
  it('writes one HTML file per route, docs sections included', () => {
    for (const path of routes) {
      expect(existsSync(join(DIST, fileFor(path))), `${path} was not prerendered`).toBe(true);
    }
    // The eight docs sections are the regression this guards: they were skipped as "parameterised"
    // and were the only routes still shipping an empty root.
    expect(routes.filter((p) => p.startsWith('/docs/')).length).toBe(8);
  });

  it('serves a real 404 page, noindex and with no canonical', () => {
    const html = read('404.html');
    expect(html).toContain('name="robots" content="noindex"');
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('property="og:url"');
    // It must be the actual not-found page, not a copy of the home page under a 404 title.
    expect(html).toContain('Error 404');
  });

  it('every page carries its OWN title — not the shell default', () => {
    const titles = new Map<string, string>();
    for (const path of routes) {
      const html = read(fileFor(path));
      const m = /<title>(.*?)<\/title>/s.exec(html);
      expect(m, `${path} has no <title>`).toBeTruthy();
      expect(html.match(/<title>/g)!.length, `${path} has more than one <title>`).toBe(1);
      titles.set(path, m![1]);
    }
    // The bug this replaced: every route served the home page's title.
    expect(new Set(titles.values()).size).toBe(titles.size);
  });

  it('every page points at the URL that owns its content', () => {
    for (const path of routes) {
      const html = read(fileFor(path));
      const m = /<link rel="canonical" href="(.*?)"/.exec(html);
      expect(m, `${path} has no canonical`).toBeTruthy();
      expect(m![1], `${path} canonical`).toBe(absoluteUrl(routeMeta(path).canonical));
    }
    // /docs and /docs/start render the same bytes; exactly one of them may own that content.
    expect(routeMeta('/docs/start').canonical).toBe('/docs');
  });

  it('marks noindex pages in the SERVED html, not only after hydration', () => {
    for (const path of routes) {
      const html = read(fileFor(path));
      const marked = html.includes('name="robots" content="noindex"');
      expect(marked, `${path} robots tag`).toBe(!routeMeta(path).indexable);
    }
  });

  it('every page has absolute og:url and og:image', () => {
    for (const path of routes) {
      const html = read(fileFor(path));
      const url = /property="og:url" content="(.*?)"/.exec(html);
      const img = /property="og:image" content="(.*?)"/.exec(html);
      expect(url?.[1], `${path} og:url`).toBe(absoluteUrl(routeMeta(path).canonical));
      expect(img?.[1]?.startsWith('https://'), `${path} og:image must be absolute`).toBe(true);
    }
  });

  it('every page ships real content, not an empty root div', () => {
    for (const path of routes) {
      const html = read(fileFor(path));
      expect(html, `${path} shipped an empty root`).not.toContain('<div id="root"></div>');
      const i = html.indexOf('<div id="root">');
      const body = html.slice(i, html.lastIndexOf('</div>'));
      const text = body
        .replace(/<script[\s\S]*?<\/script>/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      expect(text.length, `${path} rendered almost no text`).toBeGreaterThan(400);
    }
  });

  it('the entity graph is on the home page only', () => {
    expect(read('index.html')).toContain('"@graph"');
    for (const path of routes.filter((x) => x !== '/')) {
      expect(read(fileFor(path)), `${path} repeats the site graph`).not.toContain('"@graph"');
    }
  });

  it('ships robots.txt declaring the sitemap, blocking nothing', () => {
    const r = read('robots.txt');
    expect(r).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
    // Blocking AI crawlers would forfeit the citations this work exists to win.
    expect(r).not.toMatch(/Disallow:\s*\//);
  });

  it('lists exactly the routes that own their own indexable content', () => {
    const s = read('sitemap.xml');
    const listed = [...s.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    const expected = routes
      .filter((p) => routeMeta(p).indexable && routeMeta(p).canonical === p)
      .map(absoluteUrl);
    expect(listed.sort()).toEqual(expected.sort());
    // A sitemap entry asks Google to index THAT url, so neither of these belongs in one.
    expect(s).not.toContain(absoluteUrl('/sign-in'));
    expect(s).not.toContain(absoluteUrl('/docs/start'));
    expect(s).not.toContain('priority');
    expect(s).not.toContain('changefreq');
  });

  it('dates each URL from its OWN source directory, not the whole tree', () => {
    // `/pages` is the trap: a loose substring match on the key "pages" hits every file in the
    // project, because every source path contains "/pages/". That URL was being stamped with the
    // newest mtime anywhere in the repo and re-dated by any edit at all — a false claim on one page
    // that devalues the honest lastmod on the other 24.
    const dates = new Map(
      [...read('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>\s*<lastmod>(.*?)<\/lastmod>/g)].map(
        (m) => [m[1].replace(SITE_ORIGIN, ''), m[2]],
      ),
    );
    const newest = (dir: string) =>
      readdirSync(join(process.cwd(), 'src/pages', dir))
        .map((f) => statSync(join(process.cwd(), 'src/pages', dir, f)).mtimeMs)
        .reduce((a, b) => Math.max(a, b), 0);
    for (const dir of ['pages', 'pricing', 'security']) {
      const expected = new Date(newest(dir)).toISOString().slice(0, 10);
      expect(dates.get(`/${dir}`), `/${dir} lastmod`).toBe(expected);
    }
  });

  it('never contradicts itself between canonical and breadcrumb', () => {
    for (const path of routes) {
      const html = read(fileFor(path));
      const blocks = [
        ...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g),
      ].map((m) => JSON.parse(m[1]));
      const crumb = blocks.find((b) => b['@type'] === 'BreadcrumbList');
      if (!crumb) continue;
      const canonical = /<link rel="canonical" href="(.*?)"/.exec(html)?.[1];
      const last = crumb.itemListElement[crumb.itemListElement.length - 1].item;
      expect(last, `${path}: breadcrumb points somewhere the canonical does not`).toBe(canonical);
      // The handle RouteHead takes over on a client navigation — without it, hydration appends a
      // SECOND breadcrumb and the page keeps describing wherever the visitor first landed.
      expect(html, `${path} breadcrumb is not addressable`).toContain('data-route-ld');
    }
  });

  it('every page links its OWN stylesheet, not just the shared one', () => {
    // THE UNSTYLED FLASH. Vite splits CSS per route, so the served markup used to paint with only the
    // 1.8 KB shared sheet and restyle when the JS chunk pulled the real CSS in.
    // Expectation computed the SAME way the build computes it (scripts/page-css.mjs). An earlier
    // version of this test asserted merely "some non-index stylesheet is linked" — which a SHARED
    // chunk's sheet satisfied, so it stayed green with a page's own CSS deleted.
    const manifest = JSON.parse(read('.vite/manifest.json'));
    const modules = routeModules(manifest, process.cwd());
    for (const path of routes) {
      const pattern = matchPage(path)?.page.path;
      const key = pattern ? modules.get(pattern) : undefined;
      expect(key, `${path}: no page module resolved`).toBeTruthy();
      const expected = [...new Set(cssHrefs(key!, manifest))];
      expect(expected.length, `${path}: build found no stylesheet for it`).toBeGreaterThan(0);
      const html = read(fileFor(path));
      for (const href of expected) {
        expect(html, `${path} does not link ${href} — it would flash unstyled`).toContain(
          `href="/${href}"`,
        );
        expect(existsSync(join(DIST, href)), `${href} is linked but absent`).toBe(true);
      }
    }
  });

  it('serves markup React can adopt instead of rebuilding', () => {
    /* THE PAGE LOADING TWICE. Prerendering only pays off if hydration ADOPTS the served markup. Two
       things made React throw it away instead and render the whole page a second time — visibly, with
       every entry animation replaying:

       1. The prerenderer rendered a hand-built <Routes> while the browser renders <AppRoutes>, which
          wraps it in <Suspense>. With no boundary markers in the HTML React could not match the
          boundary, called it a mismatch (error #418) and regenerated the tree. The markers are the
          observable proof the server rendered the same tree the client hydrates.
       2. React 19 emits a `<link rel="preload">` for every <img>. renderToString has no head to hoist
          them to, so they came back inside the body while the client puts them in <head> — a mismatch
          at the very first child of #root, on every page.

       Both are invisible in a browser (the rebuilt DOM is identical), so only a test keeps them out. */
    for (const path of routes) {
      const html = read(fileFor(path));
      const body = html.slice(html.indexOf('<div id="root">'), html.lastIndexOf('</div>'));
      expect(body, `${path} has no Suspense boundary marker — the client tree differs`).toContain(
        '<!--$-->',
      );
      expect(
        body.match(/<link\b[^>]*>/i),
        `${path} leaves a <link> in the body; React hoists those to <head> and will not hydrate`,
      ).toBeNull();
    }
  });

  it('preloads each page own JS chunk, so hydration is not waiting on a discovery round trip', () => {
    // main.tsx resolves the landing route's chunk BEFORE hydrating (otherwise Suspense blanks the
    // prerendered page). That chunk is a dynamic import, so vite puts no modulepreload for it in the
    // shell and the browser cannot discover it until the entry bundle has parsed and asked.
    const manifest = JSON.parse(read('.vite/manifest.json'));
    const modules = routeModules(manifest, process.cwd());
    for (const path of routes) {
      const pattern = matchPage(path)?.page.path;
      const key = pattern ? modules.get(pattern) : undefined;
      const file = key ? manifest[key]?.file : undefined;
      expect(file, `${path}: no page chunk resolved`).toBeTruthy();
      const html = read(fileFor(path));
      expect(html, `${path} does not modulepreload its own chunk ${file}`).toContain(
        `<link rel="modulepreload" crossorigin href="/${file}" />`,
      );
      expect(existsSync(join(DIST, file!)), `${file} is preloaded but absent`).toBe(true);
    }
  });

  it('ships a favicon Google will actually accept', () => {
    // The mark beside a search result. Google requires a SQUARE MULTIPLE OF 48px — the site shipped
    // only a 32x32, which is below the documented minimum, so no icon appeared at all.
    const html = read('index.html');
    const icons = [...html.matchAll(/<link rel="icon"[^>]*href="\/([^"]+)"/g)].map((m) => m[1]);
    const dims = icons.map((f) => {
      const png = readFileSync(join(DIST, f));
      expect(png.subarray(1, 4).toString(), `${f} is not a PNG`).toBe('PNG');
      return { f, w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
    });
    const qualifying = dims.filter((d) => d.w === d.h && d.w % 48 === 0);
    expect(
      qualifying.length,
      `no square multiple-of-48 icon declared (have ${JSON.stringify(dims)})`,
    ).toBeGreaterThan(0);
    // The manifest must point at icons that exist, or an install gets a broken tile.
    for (const i of JSON.parse(read('site.webmanifest')).icons)
      expect(existsSync(join(DIST, i.src.slice(1))), `${i.src} missing`).toBe(true);
  });

  it('the SPA host fallback does not reinstate the soft 404', () => {
    // Caddy ignores _redirects, but it ships in dist/ and Netlify/Cloudflare Pages honour it. A
    // `/* /index.html 200` line there answers every unknown URL with the shell and a SUCCESS status,
    // undoing on those hosts exactly what the Caddyfile change removed.
    const r = read('_redirects');
    expect(r).not.toMatch(/^\s*\/\*\s+\/index\.html\s+200/m);
    expect(r).toMatch(/\/404\.html\s+404/);
  });

  it('the sitemap lastmod reflects content, not the build clock', () => {
    const dates = new Set(
      [...read('sitemap.xml').matchAll(/<lastmod>(.*?)<\/lastmod>/g)].map((m) => m[1]),
    );
    // All-identical dates means it is stamping build time, which Google discounts.
    expect(
      dates.size,
      'every lastmod is the same — that is the build clock, not real change',
    ).toBeGreaterThan(1);
  });
});
