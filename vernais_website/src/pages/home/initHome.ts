/** Home page behaviour: evidence-source row swapping + hero video playback. */
export function initHome(): void {
  const root = document.querySelector<HTMLElement>('.home-root');
  if (!root) return;

  // --- Hero video: always playing (especially critical on mobile) ---
  const heroVideo = root.querySelector<HTMLVideoElement>('.home-hero-video');
  if (heroVideo) {
    const play = () => { heroVideo.play().catch(() => {}); };

    // Initial attempt
    play();

    // Re-play if paused or ended
    heroVideo.addEventListener('pause', play, { once: true });
    heroVideo.addEventListener('ended', play, { once: true });

    // Handle iOS Safari and restrictive mobile browsers:
    // video autoplay may be blocked until the first user interaction.
    // One tap anywhere on the page can unlock it.
    const userGesturePlay = () => {
      play();
      document.removeEventListener('touchstart', userGesturePlay);
      document.removeEventListener('click', userGesturePlay);
      document.removeEventListener('scroll', userGesturePlay);
    };
    document.addEventListener('touchstart', userGesturePlay, { once: true });
    document.addEventListener('click', userGesturePlay, { once: true });
    document.addEventListener('scroll', userGesturePlay, { once: true });

    // Re-play when coming back to the tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) play();
    });
  }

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
