import { describe, it, expect } from 'vitest';
import { matchPath, rankPath } from './router';
import { PAGES } from '@/pages/registry';

/**
 * The router replaced `react-router-dom` (see the header of router.tsx for why). Matching is the
 * part that, if wrong, takes the whole site down rather than degrading — so it is tested against
 * the REAL page registry, not against invented paths.
 */
describe('matchPath', () => {
  it('matches an exact static path', () => {
    expect(matchPath('/pricing', '/pricing')).toEqual({});
  });

  it('matches the root', () => {
    expect(matchPath('/', '/')).toEqual({});
  });

  it('rejects a different path', () => {
    expect(matchPath('/pricing', '/security')).toBeNull();
  });

  it('rejects a path with extra segments', () => {
    expect(matchPath('/pricing', '/pricing/enterprise')).toBeNull();
    expect(matchPath('/docs/:section', '/docs')).toBeNull();
  });

  it('extracts a param', () => {
    expect(matchPath('/docs/:section', '/docs/asking')).toEqual({ section: 'asking' });
  });

  it('decodes an encoded param', () => {
    expect(matchPath('/docs/:section', '/docs/a%20b')).toEqual({ section: 'a b' });
  });

  it('survives a malformed escape instead of throwing', () => {
    expect(matchPath('/docs/:section', '/docs/%E0%A4%A')).toEqual({ section: '%E0%A4%A' });
  });

  it('ignores a trailing slash', () => {
    expect(matchPath('/pricing', '/pricing/')).toEqual({});
    expect(matchPath('/docs/:section', '/docs/asking/')).toEqual({ section: 'asking' });
  });

  it('is case-insensitive on static segments, like react-router', () => {
    expect(matchPath('/pricing', '/Pricing')).toEqual({});
  });

  it('ignores query and hash', () => {
    expect(matchPath('/pricing', '/pricing?a=1')).toEqual({});
    expect(matchPath('/docs/:section', '/docs/asking#find')).toEqual({ section: 'asking' });
  });

  it('the catch-all matches anything', () => {
    for (const p of ['/', '/nope', '/a/b/c']) expect(matchPath('*', p)).toEqual({});
  });
});

describe('rankPath — specificity beats declaration order', () => {
  it('a static segment outranks a param', () => {
    expect(rankPath('/docs/guides')).toBeGreaterThan(rankPath('/docs/:section'));
  });
  it('the catch-all loses to everything', () => {
    for (const p of PAGES) expect(rankPath(p.path)).toBeGreaterThan(rankPath('*'));
  });
  it('a longer path outranks a shorter one', () => {
    expect(rankPath('/docs/:section')).toBeGreaterThan(rankPath('/docs'));
  });
});

/** The behaviour `Routes` relies on: for any URL, exactly one route wins, and it is the right one. */
function resolve(pathname: string): string {
  let best: string | null = null;
  let bestRank = -Infinity;
  for (const p of [...PAGES.map((x) => x.path), '*']) {
    if (!matchPath(p, pathname)) continue;
    const r = rankPath(p);
    if (r > bestRank) {
      bestRank = r;
      best = p;
    }
  }
  return best ?? '(none)';
}

describe('the real route table', () => {
  it('every registered page resolves to itself', () => {
    for (const p of PAGES) {
      if (p.path.includes(':')) continue; // exercised separately below
      expect(resolve(p.path), `${p.path} did not resolve to itself`).toBe(p.path);
    }
  });

  it('no page is shadowed by the catch-all', () => {
    for (const p of PAGES) {
      if (p.path.includes(':')) continue;
      expect(resolve(p.path), `${p.path} fell through to 404`).not.toBe('*');
    }
  });

  it('every registered path is unique', () => {
    const paths = PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('a docs section resolves to the param route', () => {
    expect(resolve('/docs/asking')).toBe('/docs/:section');
  });

  it('an unknown URL resolves to the catch-all', () => {
    for (const p of ['/definitely-not-a-page', '/a/b/c/d']) expect(resolve(p)).toBe('*');
  });

  it('trailing slashes and casing still reach the right page', () => {
    const sample = PAGES.find((p) => p.path !== '/' && !p.path.includes(':'))!;
    expect(resolve(`${sample.path}/`)).toBe(sample.path);
    expect(resolve(sample.path.toUpperCase())).toBe(sample.path);
  });
});
