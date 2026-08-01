import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { RELEASES, KIND_LABEL, KIND_ORDER, TOTAL_CHANGES, type ChangeKind } from './changelog.data';
import './changelog.css';

type Filter = ChangeKind | 'all';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'new', label: KIND_LABEL.new },
  { id: 'improved', label: KIND_LABEL.improved },
  { id: 'fixed', label: KIND_LABEL.fixed },
];

/** Clears the sticky site nav before an entry counts as the active one. */
const SPY_OFFSET = 132;

/**
 * Changelog — /changelog.
 *
 * A release feed with a sticky left rail (every release, scroll-spied), a kind
 * filter, and deep-linkable entries. Release content is data (`changelog.data`),
 * so shipping a new release is an edit to that file alone.
 *
 * The hero class ends in `-hero`, which is the contract `SiteNav` uses to flip
 * its own theme to light-on-dark while the hero is on screen.
 */
export function ChangelogPage() {
  const location = useLocation();
  const [filter, setFilter] = useState<Filter>('all');
  const [activeId, setActiveId] = useState<string>(RELEASES[0]?.id ?? '');
  const [copiedId, setCopiedId] = useState<string>('');
  const copyTimer = useRef<number | undefined>(undefined);

  useBodyBackground('#ffffff');

  // Releases that still have at least one item under the active filter. Filtering
  // to nothing would leave an empty rail, so a release with no match drops out of
  // both the rail and the feed together.
  const visible = useMemo(
    () =>
      RELEASES.map((release) => ({
        release,
        items: filter === 'all' ? release.items : release.items.filter((i) => i.kind === filter),
      })).filter((entry) => entry.items.length > 0),
    [filter],
  );

  // Scroll-spy. Element lookups are fresh on every tick rather than cached, so a
  // filter change that removes a node can never leave us measuring a detached one.
  useEffect(() => {
    const ids = visible.map((entry) => entry.release.id);
    if (ids.length === 0) return;

    let ticking = false;
    const update = () => {
      const line = window.scrollY + SPY_OFFSET;
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top + window.scrollY <= line + 1) current = id;
      }
      setActiveId(current);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        update();
        ticking = false;
      });
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [visible]);

  // Reveal on scroll. Observes the entries currently rendered, and degrades to
  // "already visible" for readers who prefer reduced motion.
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.cl-reveal'));
    if (nodes.length === 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nodes.forEach((n) => n.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      // Positive bottom margin extends the root box DOWNWARD, so an entry just
      // below the fold is already revealed by the time it scrolls into view. A
      // negative margin here would leave a blank band under the filter on load.
      { rootMargin: '0px 0px 260px 0px', threshold: 0 },
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [visible]);

  // Deep link: /changelog#2026-07-31 opens on that release. Runs after the entry
  // exists, and only when the hash names one we actually render.
  useEffect(() => {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!hash) return;
    const el = document.getElementById(hash);
    if (!el) return;
    window.requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  }, [location.hash]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const copyLink = useCallback((id: string) => {
    const url = `${window.location.origin}/changelog#${id}`;
    const done = () => {
      setCopiedId(id);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedId(''), 1600);
    };
    // Clipboard access is unavailable on insecure origins, so fall back to a
    // temporary selection rather than failing silently.
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(done, () => undefined);
      return;
    }
    const field = document.createElement('textarea');
    field.value = url;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    try {
      document.execCommand('copy');
      done();
    } finally {
      document.body.removeChild(field);
    }
  }, []);

  const latest = RELEASES[0];

  return (
    <>
      <SiteNav />

      <div className="changelog-root">
        {/* Hero. The trailing "-hero" in the class is what SiteNav looks for. */}
        <section className="cl-hero">
          <div className="cl-hero-glow" aria-hidden="true" />
          <div className="cl-container cl-hero-inner">
            <p className="cl-eyebrow cl-hero-eyebrow">Changelog</p>
            <h1 className="cl-h1 cl-hero-h1">Everything we ship, as we ship it.</h1>
            <p className="cl-hero-line">
              New capabilities, real improvements, and the bugs we fixed. Written for the people who
              use Vernais, not for the people who built it.
            </p>
            <dl className="cl-hero-stats">
              <div className="cl-stat">
                <dt className="cl-stat-k">Releases</dt>
                <dd className="cl-stat-v">{RELEASES.length}</dd>
              </div>
              <div className="cl-stat">
                <dt className="cl-stat-k">Changes shipped</dt>
                <dd className="cl-stat-v">{TOTAL_CHANGES}</dd>
              </div>
              <div className="cl-stat">
                <dt className="cl-stat-k">Latest</dt>
                <dd className="cl-stat-v">{latest?.date}</dd>
              </div>
            </dl>
          </div>
        </section>

        <div className="cl-container cl-body">
          {/* Sticky release rail */}
          <aside className="cl-rail" aria-label="Releases">
            <p className="cl-rail-title">Releases</p>
            <nav>
              <ul className="cl-rail-list">
                {visible.map(({ release }) => (
                  <li key={release.id}>
                    <a
                      className={`cl-rail-item${activeId === release.id ? ' is-active' : ''}`}
                      href={`#${release.id}`}
                      aria-current={activeId === release.id ? 'true' : undefined}
                    >
                      <span className="cl-rail-dot" aria-hidden="true" />
                      <span className="cl-rail-text">
                        <span className="cl-rail-date">{release.short}</span>
                        <span className="cl-rail-name">{release.title}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          <main className="cl-main">
            {/* Filter */}
            <div className="cl-filter" role="group" aria-label="Filter changes by kind">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`cl-chip${filter === f.id ? ' is-on' : ''}`}
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {visible.map(({ release, items }, index) => (
              <article key={release.id} id={release.id} className="cl-release cl-reveal">
                <header className="cl-release-head">
                  <div className="cl-release-meta">
                    <time className="cl-date" dateTime={release.iso}>
                      {release.date}
                    </time>
                    {index === 0 && filter === 'all' && <span className="cl-latest">Latest</span>}
                  </div>
                  <h2 className="cl-h2">
                    <a className="cl-anchor" href={`#${release.id}`}>
                      {release.title}
                    </a>
                    <button
                      type="button"
                      className="cl-copy"
                      onClick={() => copyLink(release.id)}
                      aria-label={`Copy link to ${release.title}`}
                    >
                      {copiedId === release.id ? 'Copied' : 'Copy link'}
                    </button>
                  </h2>
                  <p className="cl-summary">{release.summary}</p>
                </header>

                {KIND_ORDER.map((kind) => {
                  const group = items.filter((i) => i.kind === kind);
                  if (group.length === 0) return null;
                  return (
                    <section key={kind} className="cl-group">
                      <h3 className={`cl-kind cl-kind--${kind}`}>
                        <span className="cl-kind-dot" aria-hidden="true" />
                        {KIND_LABEL[kind]}
                        <span className="cl-kind-count">{group.length}</span>
                      </h3>
                      <ul className="cl-items">
                        {group.map((item) => (
                          <li key={item.lead} className="cl-item">
                            <b className="cl-item-lead">{item.lead}</b>
                            <span className="cl-item-text">{item.text}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </article>
            ))}

            <p className="cl-foot-note">
              Releases before June 2026 predate this changelog. Want the detail behind a change? The{' '}
              <a className="cl-link" href="/docs">
                documentation
              </a>{' '}
              covers how each capability works.
            </p>
          </main>
        </div>
      </div>

      <Footer />
    </>
  );
}
