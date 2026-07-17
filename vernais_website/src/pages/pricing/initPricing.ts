/**
 * Pricing page interactivity: the Monthly / Annual billing toggle.
 * Elements carry `data-monthly` / `data-annual` (price figures) and
 * `data-note-monthly` / `data-note-annual` (the small note under each price).
 * Flipping the toggle swaps their text — no numbers are hard-coded here, so
 * the markup stays the single source of truth.
 */
export function initPricing(): void {
  const root = document.querySelector('.pricing-root');
  if (!root) return;

  const toggle = root.querySelector('.pricing-toggle');
  if (!toggle) return;

  const buttons = Array.from(toggle.querySelectorAll('.pricing-toggle-btn'));
  const figures = Array.from(root.querySelectorAll('[data-monthly]'));
  const notes = Array.from(root.querySelectorAll('[data-note-monthly]'));

  function apply(period: string) {
    const annual = period === 'annual';

    for (const el of figures) {
      const next = annual ? el.getAttribute('data-annual') : el.getAttribute('data-monthly');
      if (next != null) el.textContent = next;
    }
    for (const el of notes) {
      const next = annual
        ? el.getAttribute('data-note-annual')
        : el.getAttribute('data-note-monthly');
      if (next != null) el.textContent = next;
    }
    for (const btn of buttons) {
      const on = btn.getAttribute('data-period') === period;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  for (const btn of buttons) {
    btn.addEventListener('click', () => apply(btn.getAttribute('data-period') || 'monthly'));
  }

  apply('monthly');
}
