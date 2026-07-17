import { describe, it, expect } from 'vitest';
import { PAGES, FOOTER_GROUPS } from './registry';

describe('page registry', () => {
  it('has unique paths', () => {
    const paths = PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('every page has a component and a non-empty label', () => {
    for (const p of PAGES) {
      expect(p.Component, `${p.path} Component`).toBeTruthy();
      expect(p.label?.length, `${p.path} label`).toBeGreaterThan(0);
    }
  });

  it('nav and footer values are from the allowed sets', () => {
    for (const p of PAGES) {
      if (p.nav) expect(['main', 'product']).toContain(p.nav);
      if (p.footer) expect(FOOTER_GROUPS).toContain(p.footer);
    }
  });

  it('every page has an SEO title and a description within length limits', () => {
    for (const p of PAGES) {
      expect(p.title, `${p.path} title`).toBeTruthy();
      expect(p.title!.length, `${p.path} title length`).toBeLessThanOrEqual(70);
      expect(p.description, `${p.path} description`).toBeTruthy();
      expect(p.description!.length, `${p.path} description length`).toBeLessThanOrEqual(165);
    }
  });

  it('titles and descriptions contain no dashes (copy rule)', () => {
    // em dash, en dash, or a spaced hyphen. Compound-word hyphens (real-time) are allowed.
    const dash = /[—–]|\s-\s/;
    for (const p of PAGES) {
      expect(dash.test(p.title!), `${p.path} title has a dash`).toBe(false);
      expect(dash.test(p.description!), `${p.path} description has a dash`).toBe(false);
    }
  });
});
