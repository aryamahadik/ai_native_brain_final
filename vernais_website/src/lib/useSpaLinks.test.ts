import { describe, it, expect } from 'vitest';
import { resolveLinkAction } from './useSpaLinks';
import { RELEASES } from '@/pages/changelog/changelog.data';

/**
 * The delegated link handler decides, for every anchor on the site, whether the router takes the
 * click or the browser keeps it. Getting that wrong is not a degraded experience — it sends the
 * reader to a different page. The decision is a pure function so it can be pinned here without a
 * DOM, which is why the hook is a thin wrapper around it.
 */
const ORIGIN = 'https://vernais.com';

describe('in-page fragments stay on the page', () => {
  it('a bare fragment does not navigate to the home page', () => {
    // THE REGRESSION. Resolved against the ORIGIN rather than the current page, `#2026-08-01`
    // became `/#2026-08-01`, so clicking a release in the changelog rail loaded the home page.
    expect(resolveLinkAction('#2026-08-01', `${ORIGIN}/changelog`)).toEqual({ kind: 'in-page' });
  });

  it('every real changelog release is an in-page jump from /changelog', () => {
    for (const release of RELEASES) {
      expect(
        resolveLinkAction(`#${release.id}`, `${ORIGIN}/changelog`),
        `${release.id} (${release.short}) left the changelog`,
      ).toEqual({ kind: 'in-page' });
    }
  });

  it('holds for the legal contents and the docs headings too', () => {
    expect(resolveLinkAction('#agreement', `${ORIGIN}/terms`)).toEqual({ kind: 'in-page' });
    expect(resolveLinkAction('#cookies', `${ORIGIN}/privacy`)).toEqual({ kind: 'in-page' });
    expect(resolveLinkAction('#find-a-root-cause', `${ORIGIN}/docs/asking`)).toEqual({
      kind: 'in-page',
    });
  });

  it('an absolute link to the current page + fragment is still an in-page jump', () => {
    expect(resolveLinkAction('/changelog#2026-07-26', `${ORIGIN}/changelog`)).toEqual({
      kind: 'in-page',
    });
  });

  it('a bare # means the top of this page, not a route change', () => {
    expect(resolveLinkAction('#', `${ORIGIN}/pricing`)).toEqual({ kind: 'in-page' });
  });

  it('a fragment survives an existing query string', () => {
    expect(resolveLinkAction('#billing', `${ORIGIN}/terms?ref=email`)).toEqual({ kind: 'in-page' });
  });
});

describe('real navigations still route', () => {
  it('an absolute path navigates', () => {
    expect(resolveLinkAction('/pricing', `${ORIGIN}/changelog`)).toEqual({
      kind: 'navigate',
      to: '/pricing',
    });
  });

  it('a cross-page fragment navigates and keeps the fragment', () => {
    // Not the current document, so the target page's own hash effect scrolls after it mounts.
    expect(resolveLinkAction('/changelog#2026-07-19', `${ORIGIN}/pricing`)).toEqual({
      kind: 'navigate',
      to: '/changelog#2026-07-19',
    });
  });

  it('query and hash are both carried through', () => {
    expect(resolveLinkAction('/docs?q=a#b', `${ORIGIN}/`)).toEqual({
      kind: 'navigate',
      to: '/docs?q=a#b',
    });
  });

  it('a relative path resolves against the current page, not the origin', () => {
    expect(resolveLinkAction('asking', `${ORIGIN}/docs/`)).toEqual({
      kind: 'navigate',
      to: '/docs/asking',
    });
  });

  it('re-clicking the current page without a fragment is still ours (no reload)', () => {
    expect(resolveLinkAction('/pricing', `${ORIGIN}/pricing`)).toEqual({
      kind: 'navigate',
      to: '/pricing',
    });
  });

  it('a different query on the same path is a navigation, not an in-page jump', () => {
    expect(resolveLinkAction('/docs?q=b', `${ORIGIN}/docs?q=a`)).toEqual({
      kind: 'navigate',
      to: '/docs?q=b',
    });
  });
});

describe('off-site links are never routed', () => {
  it('rejects another origin', () => {
    for (const href of ['https://evil.com/x', '//evil.com/x', 'http://vernais.com/x']) {
      expect(resolveLinkAction(href, `${ORIGIN}/`), href).toEqual({ kind: 'external' });
    }
  });

  it('rejects the CVE-2025-68470 backslash bypass, from a nested page too', () => {
    // A single leading slash, so a `startsWith('/') && !startsWith('//')` prefix test passes it —
    // but the URL parser resolves it to another origin. Changing the base to the current page must
    // not reopen this.
    for (const href of ['/\\evil.com', '/\\/evil.com', '/\\\\evil.com']) {
      expect(resolveLinkAction(href, `${ORIGIN}/docs/asking`), href).toEqual({ kind: 'external' });
    }
  });

  it('leaves non-http schemes alone', () => {
    for (const href of ['mailto:hi@vernais.com', 'tel:+15550100', 'javascript:void 0']) {
      expect(resolveLinkAction(href, `${ORIGIN}/contact`), href).toEqual({ kind: 'external' });
    }
  });
});
