/**
 * Docs-page scroll-spy. Highlights the current section in both the left
 * navigation tree and the right "On this page" outline as the reader scrolls.
 * Because the page is React-injected, this runs once after the markup mounts
 * and cleans up its listeners on unmount. Falls back gracefully: the anchor
 * links still work as plain jump links if this never runs.
 *
 * @returns a cleanup function that removes the scroll/resize listeners.
 */
export function initDocs(): () => void {
  const root = document.querySelector<HTMLElement>('.docs-root');
  if (!root) return () => {};

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasIO = 'IntersectionObserver' in window;

  // --- reveal on scroll ---
  // Elements tagged `.docs-reveal` rise into place when they enter the viewport.
  // Reduced-motion users (and browsers without IntersectionObserver) get the
  // settled final state immediately, so content is never left hidden.
  const reveals = Array.from(root.querySelectorAll<HTMLElement>('.docs-reveal'));
  let revealIO: IntersectionObserver | null = null;
  if (reduced || !hasIO) {
    reveals.forEach((el) => el.classList.add('is-visible'));
  } else {
    revealIO = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            obs.unobserve(e.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    );
    reveals.forEach((el) => revealIO!.observe(el));
  }

  const links = Array.from(
    root.querySelectorAll<HTMLAnchorElement>('.docs-nav a[href^="#"], .docs-toc a[href^="#"]'),
  );
  if (links.length === 0) return () => revealIO?.disconnect();

  // Unique scroll targets referenced by the nav, each mapped to the section
  // (`[data-doc-section]`) that encloses it — so a deep area anchor still lights
  // up its parent section in the right-hand outline.
  interface Target {
    id: string;
    el: HTMLElement;
    sectionId: string;
  }
  const targets: Target[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    const id = decodeURIComponent(link.hash.slice(1));
    if (!id || seen.has(id)) continue;
    const el = document.getElementById(id);
    if (!el) continue;
    seen.add(id);
    const section = el.closest<HTMLElement>('[data-doc-section]');
    targets.push({ id, el, sectionId: section?.id || id });
  }
  if (targets.length === 0) return () => revealIO?.disconnect();

  // Nav links appear in a different order than their targets on the page (the
  // right-hand TOC links are collected after the left tree), so sort by document
  // position — `update()` below relies on ascending page order.
  targets.sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );

  const OFFSET = 96; // clears the sticky site nav before a section counts as active

  const update = (): void => {
    const line = window.scrollY + OFFSET;
    let active = targets[0];
    for (const t of targets) {
      const top = t.el.getBoundingClientRect().top + window.scrollY;
      if (top <= line + 1) active = t;
    }
    for (const link of links) {
      const id = decodeURIComponent(link.hash.slice(1));
      const on = id === active.id || id === active.sectionId;
      link.classList.toggle('is-active', on);
    }
  };

  let ticking = false;
  const onScroll = (): void => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      ticking = false;
      update();
    });
  };

  // On mobile the nav lives inside a <details> disclosure. Collapse it after a
  // link is tapped so the reader lands on the section instead of staring at the
  // open menu covering it.
  const mobnav = root.querySelector<HTMLDetailsElement>('.docs-mobnav');
  const closeMobnav = (e: Event): void => {
    if (!mobnav || !mobnav.open) return;
    if ((e.target as HTMLElement)?.closest('.docs-nav-link')) mobnav.open = false;
  };
  mobnav?.addEventListener('click', closeMobnav);

  update();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  return () => {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    mobnav?.removeEventListener('click', closeMobnav);
    revealIO?.disconnect();
  };
}
