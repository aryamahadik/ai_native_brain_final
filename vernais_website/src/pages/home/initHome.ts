/** Home page behaviour: clicking an evidence-source row swaps the left visual. */
export function initHome(): void {
  const root = document.querySelector<HTMLElement>('.home-root');
  if (!root) return;

  // Ensure the hero video keeps playing (handles React re-renders / pause events)
  const heroVideo = root.querySelector<HTMLVideoElement>('.home-hero-video');
  if (heroVideo) {
    const play = () => { heroVideo.play().catch(() => {}); };
    play();
    heroVideo.addEventListener('pause', play, { once: true });
    heroVideo.addEventListener('ended', play, { once: true });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) heroVideo.play().catch(() => {});
    });
  }

  const visual = root.querySelector<HTMLElement>('#home-evi-visual');
  // Optional: the placeholder's prose label is gone once the slot embeds its motion
  // graphic, but the rows still select and still swap the art behind the card.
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
