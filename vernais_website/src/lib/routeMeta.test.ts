import { describe, it, expect } from 'vitest';
import { routeMeta, concreteRoutes, matchPage } from '@/lib/routeMeta';
import { DOC_SECTIONS } from '@/pages/docs/docsMeta';
import { SECTIONS } from '@/pages/docs/sections.generated';
import { PAGES } from '@/pages/registry';

/**
 * The bug these exist for: `RouteHead` resolved routes with `p.path === pathname`, which cannot
 * match a pattern. `/docs/start` therefore matched nothing, took the not-found branch, and wrote
 * `noindex` onto all eight real documentation pages as soon as React hydrated — while the
 * prerendered HTML for the same URL said the opposite. Nothing failed loudly; the pages simply
 * asked to be removed from the index.
 */
describe('routeMeta', () => {
  it('matches parameterised routes, not just literal ones', () => {
    for (const s of DOC_SECTIONS) {
      const m = routeMeta(`/docs/${s.id}`);
      expect(m.indexable, `/docs/${s.id} must be indexable`).toBe(true);
      expect(m.title).toContain(s.label);
      expect(m.description).toBe(s.why);
    }
  });

  it('gives each docs section its own title and description', () => {
    const titles = DOC_SECTIONS.map((s) => routeMeta(`/docs/${s.id}`).title);
    const descriptions = DOC_SECTIONS.map((s) => routeMeta(`/docs/${s.id}`).description);
    expect(new Set(titles).size).toBe(DOC_SECTIONS.length);
    expect(new Set(descriptions).size).toBe(DOC_SECTIONS.length);
  });

  it('canonicalises /docs/start onto /docs — they render the same page', () => {
    expect(routeMeta('/docs/start').canonical).toBe('/docs');
    expect(routeMeta('/docs').canonical).toBe('/docs');
    expect(routeMeta('/docs/asking').canonical).toBe('/docs/asking');
  });

  it('treats a trailing slash as the same page', () => {
    expect(routeMeta('/pricing/').canonical).toBe('/pricing');
    expect(routeMeta('/pricing/').indexable).toBe(true);
    expect(routeMeta('/docs/asking/').title).toBe(routeMeta('/docs/asking').title);
  });

  it('refuses to index an unknown URL', () => {
    expect(routeMeta('/nope').indexable).toBe(false);
    // A valid-looking pattern match with a bogus parameter renders the first section, so it MUST
    // be noindex — otherwise /docs/<anything> is an unlimited supply of duplicate pages.
    expect(routeMeta('/docs/not-a-section').indexable).toBe(false);
  });

  it('honours a registry noindex without hiding the page', () => {
    expect(routeMeta('/sign-in').indexable).toBe(false);
    expect(concreteRoutes()).toContain('/sign-in');
  });

  it('separates "unlisted on purpose" from "not a page"', () => {
    // A canonical claims a URL is where some content lives. /sign-in is a real page kept out of the
    // index and keeps its canonical; /typo is not a page and must not claim one — otherwise
    // hydration puts back on every 404 exactly the tag the prerenderer strips from 404.html.
    expect(routeMeta('/sign-in').known).toBe(true);
    expect(routeMeta('/nope').known).toBe(false);
    expect(routeMeta('/docs/not-a-section').known).toBe(false);
    for (const s of DOC_SECTIONS) expect(routeMeta(`/docs/${s.id}`).known).toBe(true);
  });

  it('prefers the more specific route when two patterns match', () => {
    expect(matchPage('/docs')?.page.path).toBe('/docs');
    expect(matchPage('/docs/team')?.page.path).toBe('/docs/:section');
  });

  it('expands every parameterised route it lists', () => {
    const routes = concreteRoutes();
    expect(routes.some((r) => r.includes(':'))).toBe(false);
    for (const p of PAGES) {
      if (p.path.includes(':')) continue;
      expect(routes, `${p.path} missing`).toContain(p.path);
    }
    for (const s of DOC_SECTIONS) expect(routes).toContain(`/docs/${s.id}`);
  });
});

/**
 * `docsMeta.ts` duplicates ~1 KB of `sections.generated.ts` so the site-wide <head> does not have to
 * import that module's 694 KB of raw section markup. The duplication is only safe because this fails
 * when it drifts. A test may import the heavy module; the shipped bundle may not.
 */
describe('docs metadata stays in step with the generated source', () => {
  it('has the same sections, in the same order, with the same copy', () => {
    expect(DOC_SECTIONS.map((s) => s.id)).toEqual(SECTIONS.map((s) => s.id));
    for (const s of SECTIONS) {
      const meta = DOC_SECTIONS.find((m) => m.id === s.id)!;
      expect(meta.label, `${s.id} label`).toBe(s.label);
      expect(meta.why, `${s.id} why`).toBe(s.why);
    }
  });
});
