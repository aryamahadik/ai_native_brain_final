import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { SECTIONS, MARKUP, TOTAL_GUIDES, TOTAL_SECTIONS } from './sections.generated';
import './docs.css';

/**
 * Documentation — /docs and /docs/:section.
 *
 * Each of the 8 sections is its own ROUTE (a real page, not a hash on one giant
 * page). A persistent shell holds the left navigation (every section + its
 * guides), the injected content for the CURRENT section, and a right "On this
 * page" outline of that section's guides. A scroll-spy keeps both the left nav
 * and the outline in sync with what the reader is currently looking at.
 */
export function DocsPage() {
  const { section: sectionParam } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const section = useMemo(
    () => SECTIONS.find((s) => s.id === sectionParam) || SECTIONS[0],
    [sectionParam],
  );
  const sectionIndex = SECTIONS.findIndex((s) => s.id === section.id);
  const prev = sectionIndex > 0 ? SECTIONS[sectionIndex - 1] : null;
  const next = sectionIndex < SECTIONS.length - 1 ? SECTIONS[sectionIndex + 1] : null;

  const [activeGuide, setActiveGuide] = useState(section.guides[0]?.slug || '');
  const [mobOpen, setMobOpen] = useState(false);

  useBodyBackground('#ffffff');

  // The section content is injected ONCE per section (not on every scroll-spy state
  // change). Memoising by section.id keeps the DOM nodes stable — re-injecting 137KB
  // on each activeGuide change would detach the scroll targets and re-run the reveal.
  const content = useMemo(
    () => (
      <div className="docs-doc-list" dangerouslySetInnerHTML={{ __html: MARKUP[section.id] }} />
    ),
    [section.id],
  );

  // On section (or hash) change: jump to the requested guide, else the top.
  // `useScrollToTop` skips when a hash is present, so we own the scroll here.
  // The scroll-spy below (not this effect) owns the active-guide highlight.
  useEffect(() => {
    const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
    const el = hash ? document.getElementById(hash) : null;
    window.requestAnimationFrame(() => {
      if (el) el.scrollIntoView({ block: 'start' });
      else window.scrollTo(0, 0);
    });
  }, [section.id, location.hash]);

  // Scroll-spy — highlight the guide the reader is currently on (left nav + outline).
  // Elements are looked up FRESH on every tick (getElementById), never cached: the
  // injected content div is memoised so its nodes are stable, but re-querying is the
  // robust guarantee against ever reading a detached node (which returns top 0).
  useEffect(() => {
    const OFFSET = 108; // clears the sticky site nav before a guide counts as active
    const slugs = section.guides.map((g) => g.slug);
    if (!slugs.length) return;

    let ticking = false;
    const update = () => {
      const line = window.scrollY + OFFSET;
      let current = slugs[0];
      for (const s of slugs) {
        const el = document.getElementById(s);
        if (el && el.getBoundingClientRect().top + window.scrollY <= line + 1) current = s;
      }
      setActiveGuide(current);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        update();
      });
    };
    // deferred initial sync (out of the effect body → no cascading render)
    const raf = window.requestAnimationFrame(update);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.id]);

  // Same-section guide → smooth-scroll + sync the hash (no remount).
  // Cross-section link → a real client-side navigation.
  const goGuide = useCallback(
    (secId: string, gslug: string) => (e: React.MouseEvent) => {
      e.preventDefault();
      setMobOpen(false);
      if (secId === section.id) {
        const el = document.getElementById(gslug);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.history.replaceState(null, '', `/docs/${secId}#${gslug}`);
        setActiveGuide(gslug);
      } else {
        navigate(`/docs/${secId}#${gslug}`);
      }
    },
    [section.id, navigate],
  );

  const goSection = useCallback(
    (secId: string) => (e: React.MouseEvent) => {
      e.preventDefault();
      setMobOpen(false);
      if (secId === section.id) window.scrollTo({ top: 0, behavior: 'smooth' });
      else navigate(`/docs/${secId}`);
    },
    [section.id, navigate],
  );

  const renderNav = (mobile: boolean) => (
    <nav className="docs-nav" aria-label={mobile ? 'Documentation (mobile)' : 'Documentation'}>
      {SECTIONS.map((sec) => {
        const current = sec.id === section.id;
        return (
          <div className="docs-nav-group" key={sec.id}>
            <a
              className={'docs-nav-heading docs-nav-sec' + (current ? ' is-current' : '')}
              href={`/docs/${sec.id}`}
              onClick={goSection(sec.id)}
            >
              {sec.label}
            </a>
            <ul>
              {sec.guides.map((g) => (
                <li key={g.slug}>
                  <a
                    className={
                      'docs-nav-link' + (current && g.slug === activeGuide ? ' is-active' : '')
                    }
                    href={`/docs/${sec.id}#${g.slug}`}
                    onClick={goGuide(sec.id, g.slug)}
                  >
                    {g.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      <SiteNav />
      <div className="docs-root">
        <section className="docs-shell docs-white">
          <div className="docs-container">
            {/* Mobile-only nav disclosure (shown < 960px) */}
            <details
              className="docs-mobnav"
              open={mobOpen}
              onToggle={(e) => setMobOpen((e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary>
                <span className="docs-mobnav-label">{section.label}</span>
                <span className="docs-mobnav-chev" aria-hidden="true">
                  &rsaquo;
                </span>
              </summary>
              {renderNav(true)}
            </details>

            <div className="docs-layout">
              {/* LEFT · navigation */}
              <aside className="docs-side" aria-label="Documentation navigation">
                {renderNav(false)}
              </aside>

              {/* CENTER · article */}
              <main className="docs-main">
                <header className="docs-pagehead">
                  <p className="docs-eyebrow">
                    <span className="docs-eyebrow-num">
                      {String(sectionIndex + 1).padStart(2, '0')}
                    </span>
                    Documentation
                  </p>
                  <h1 className="docs-h1 docs-pagehead-title">{section.label}</h1>
                  {section.why && <p className="docs-lead docs-pagehead-why">{section.why}</p>}
                </header>

                {content}

                {/* prev / next section */}
                <nav className="docs-pager" aria-label="Section navigation">
                  {prev ? (
                    <a
                      className="docs-pager-a docs-pager-prev"
                      href={`/docs/${prev.id}`}
                      onClick={goSection(prev.id)}
                    >
                      <span className="docs-pager-dir">&larr; Previous</span>
                      <span className="docs-pager-t">{prev.label}</span>
                    </a>
                  ) : (
                    <span />
                  )}
                  {next ? (
                    <a
                      className="docs-pager-a docs-pager-next"
                      href={`/docs/${next.id}`}
                      onClick={goSection(next.id)}
                    >
                      <span className="docs-pager-dir">Next &rarr;</span>
                      <span className="docs-pager-t">{next.label}</span>
                    </a>
                  ) : (
                    <span />
                  )}
                </nav>
              </main>

              {/* RIGHT · on this page */}
              <aside className="docs-toc" aria-label="On this page">
                <p className="docs-toc-heading">On this page</p>
                <ul className="docs-toc-list">
                  {section.guides.map((g) => (
                    <li key={g.slug}>
                      <a
                        className={'docs-toc-link' + (g.slug === activeGuide ? ' is-active' : '')}
                        href={`/docs/${section.id}#${g.slug}`}
                        onClick={goGuide(section.id, g.slug)}
                      >
                        {g.title}
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="docs-toc-count">
                  {TOTAL_GUIDES} guides · {TOTAL_SECTIONS} sections
                </p>
              </aside>
            </div>
          </div>
        </section>
      </div>
      <Footer />
    </>
  );
}
