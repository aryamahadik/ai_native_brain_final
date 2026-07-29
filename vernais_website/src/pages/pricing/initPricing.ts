/**
 * Pricing page interactivity: the Monthly / Annual billing toggle.
 * Elements carry `data-monthly` / `data-annual` (price figures) and
 * `data-note-monthly` / `data-note-annual` (the small note under each price).
 * Flipping the toggle swaps their text — no numbers are hard-coded here, so
 * the markup stays the single source of truth.
 */
/**
 * PRICES OFF SWITCH. `VITE_PRICING_VISIBLE=0` replaces every price figure with "Coming soon" and
 * hides the billing toggle, so the page still describes what each tier INCLUDES — the seats,
 * signals, storage and SLA are the reason to read it — without quoting a number we are not charging
 * yet. Flip the variable back to restore; nothing is deleted and no markup is duplicated, so the
 * real figures cannot drift away from the ones the app bills on while they are hidden.
 *
 * DEFAULTS TO HIDDEN while the product is free to try. I first defaulted this to visible on the
 * reasoning that a page which hides its prices because a variable was forgotten is worse than one
 * that shows them — but that argument only holds once prices are the intended state. They are not
 * yet, and a default that has to be remembered on every deploy is the one that actually gets
 * forgotten. Set VITE_PRICING_VISIBLE=1 to put the real figures back.
 */
export function pricingVisible(): boolean {
  const v = String(import.meta.env.VITE_PRICING_VISIBLE ?? '0').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on' || v === 'yes';
}

/** Swap every price for "Coming soon" and remove the monthly/annual control. */
function hidePrices(root: Element): void {
  root.classList.add('pricing-root--no-price');
  for (const el of Array.from(root.querySelectorAll('.pricing-price'))) {
    el.innerHTML = '<span class="pricing-price-soon">Coming soon</span>';
  }
  for (const el of Array.from(root.querySelectorAll('.pricing-price-note'))) {
    el.textContent = 'Pricing announced soon';
  }
  for (const el of Array.from(root.querySelectorAll('.pricing-billing-toggle'))) {
    el.remove();                       // removed, not just hidden — nothing left to tab into
  }

  /* The figures are not only in the price slot. A card's capacity line reads
     "10M signals/mo · $50/M overage", and the explainer prose quotes "$299 (Starter) to $3,999".
     Leaving those next to "Coming soon" would contradict it on the same screen.

     TWO RULES, because the two cases are not alike:
     · A capacity line carries the money as a TRAILING clause, so dropping it leaves a true, useful
       sentence — "10M signals/mo". The capacity is the reason to read the card; keep it.
     · Prose weaves the figure into the grammar, and there is no honest way to excise a number from
       the middle of a sentence. Those paragraphs are HIDDEN whole rather than mangled — a missing
       explanation is recoverable, a garbled one is not. */
  for (const el of Array.from(root.querySelectorAll('.pricing-tier-list span'))) {
    const t = el.textContent || '';
    if (!t.includes('$')) continue;
    const trimmed = t.replace(/\s*[·•]\s*\$[^·•]*$/, '').trim();
    if (trimmed && trimmed !== t) el.textContent = trimmed;
  }
  for (const el of Array.from(root.querySelectorAll('.pricing-body, .pricing-faq p, p'))) {
    if ((el.textContent || '').includes('$')) el.setAttribute('hidden', '');
  }
}

export function initPricing(): void {
  const root = document.querySelector('.pricing-root');
  if (!root) return;

  if (!pricingVisible()) {
    hidePrices(root);
    return;                            // no toggle to wire up once it is gone
  }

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
