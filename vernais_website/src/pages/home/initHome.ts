/** Home page behaviour: evidence-source row swapping. */
export function initHome(): void {
  const root = document.querySelector<HTMLElement>('.home-root');
  if (!root) return;

  // --- Evidence visual switcher ---
  const visual = root.querySelector<HTMLElement>('#home-evi-visual');
  const label = root.querySelector<HTMLElement>('#home-evi-visual-label');
  const cards = Array.from(root.querySelectorAll<HTMLElement>('.home-evi-card'));
  if (!visual || !cards.length) return;

  const select = (card: HTMLElement) => {
    cards.forEach((c) => {
      c.classList.toggle('is-active', c === card);
      c.setAttribute('aria-selected', String(c === card));
    });
    const art = card.dataset.art;
    const graphic = card.dataset.graphic;
    if (art) visual.style.setProperty('--vph-art', `url('${art}')`);
    if (graphic && label) label.textContent = graphic;
  };

  cards.forEach((card) => {
    card.addEventListener('click', () => select(card));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        select(card);
      }
    });
  });
}
