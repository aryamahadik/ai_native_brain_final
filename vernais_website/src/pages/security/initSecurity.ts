/**
 * Security page behaviour: reveal-on-scroll, one count-up figure, and the audit
 * accordion. Runs once after the markup mounts. All motion is gated on
 * prefers-reduced-motion. Because the page is React-injected, this always runs
 * when the page renders — the reveal never leaves content permanently hidden.
 */
export function initSecurity(): void {
  const root = document.querySelector<HTMLElement>('.security-root');
  if (!root) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasIO = 'IntersectionObserver' in window;

  // --- reveal on scroll ---
  const reveals = Array.from(root.querySelectorAll<HTMLElement>('.sec-reveal'));
  if (reduced || !hasIO) {
    reveals.forEach((el) => el.classList.add('is-visible'));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-visible');
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    );
    reveals.forEach((el) => io.observe(el));
  }

  // --- count-up figures ([data-count]) ---
  const runCount = (el: HTMLElement) => {
    const target = Number(el.dataset.count || '0');
    if (reduced) {
      el.textContent = String(target);
      return;
    }
    const dur = 1200;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      el.textContent = String(Math.round(target * eased));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const counters = Array.from(root.querySelectorAll<HTMLElement>('[data-count]'));
  if (!hasIO) {
    counters.forEach(runCount);
  } else {
    const cio = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            runCount(e.target as HTMLElement);
            cio.unobserve(e.target);
          }
        });
      },
      { threshold: 0.6 },
    );
    counters.forEach((el) => cio.observe(el));
  }

  // --- audit accordion(s) ---
  root.querySelectorAll<HTMLElement>('.sec-audit-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const panel = document.getElementById(btn.getAttribute('aria-controls') || '');
      const open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!open));
      if (!panel) return;
      if (open) panel.setAttribute('hidden', '');
      else panel.removeAttribute('hidden');
    });
  });
}
