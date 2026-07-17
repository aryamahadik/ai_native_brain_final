/**
 * Motion-graphics runtime. Plays each `.mg[data-mg]` graphic once when it scrolls
 * into view (adds `.is-visible`, which the graphic's CSS uses to start its build
 * animations), and drives `[data-count]` count-ups and `[data-type]` typewriters.
 * Marquees / orbits / glows / spinners loop on their own via CSS. All motion is
 * gated on prefers-reduced-motion — reduced users get the settled final state.
 */
export function initMotion(): void {
  const graphics = Array.from(document.querySelectorAll<HTMLElement>('.mg[data-mg]'));
  if (graphics.length === 0) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const setFinalCount = (el: HTMLElement) => {
    const target = Number(el.dataset.count || '0');
    el.textContent = formatNumber(target, el.dataset.suffix, el.dataset.prefix);
  };

  const runCount = (el: HTMLElement) => {
    const target = Number(el.dataset.count || '0');
    const dur = Number(el.dataset.dur || '1300');
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const v = target * (1 - Math.pow(1 - k, 3));
      el.textContent = formatNumber(v, el.dataset.suffix, el.dataset.prefix);
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const runType = (el: HTMLElement) => {
    const full = el.dataset.type || '';
    const speed = Number(el.dataset.speed || '45');
    let i = 0;
    el.textContent = '';
    el.classList.add('mg-typing');
    const step = () => {
      el.textContent = full.slice(0, i);
      if (i++ <= full.length) {
        window.setTimeout(step, speed);
      } else {
        el.classList.remove('mg-typing');
      }
    };
    step();
  };

  const play = (el: HTMLElement) => {
    el.classList.add('is-visible');
    el.querySelectorAll<HTMLElement>('[data-count]').forEach(runCount);
    el.querySelectorAll<HTMLElement>('[data-type]').forEach(runType);
  };

  if (reduced) {
    graphics.forEach((el) => {
      el.classList.add('is-visible', 'mg-static');
      el.querySelectorAll<HTMLElement>('[data-count]').forEach(setFinalCount);
      el.querySelectorAll<HTMLElement>('[data-type]').forEach((e) => {
        e.textContent = e.dataset.type || '';
      });
    });
    return;
  }

  if (!('IntersectionObserver' in window)) {
    graphics.forEach(play);
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          play(e.target as HTMLElement);
          io.unobserve(e.target);
        }
      });
    },
    { threshold: 0.25 },
  );
  graphics.forEach((el) => io.observe(el));
}

function formatNumber(v: number, suffix?: string, prefix?: string): string {
  const rounded = Math.round(v);
  const s = rounded >= 1000 ? rounded.toLocaleString('en-US') : String(rounded);
  return `${prefix ?? ''}${s}${suffix ?? ''}`;
}
