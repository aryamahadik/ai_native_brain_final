import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { PAGES } from '@/pages/registry';
import { NavAccount } from './NavAccount';
import './SiteNav.css';

/**
 * One-line descriptors shown in the full-width Product mega panel, keyed by
 * route. Kept local to the nav (not the registry) since they only exist to
 * give the dropdown a premium, self-explaining feel.
 */
const PRODUCT_BLURBS: Record<string, string> = {
  '/ai-brain': 'Instant answers and root cause from your data',
  '/integrations': 'Every tool you run, unified in one graph',
  '/pages': 'Living docs and knowledge your team can trust',
  '/live-chat': 'Real time chat your agents work inside',
  '/virtual-meet': 'Meetings with an AI that remembers everything',
  '/tickets': 'Tickets that move themselves forward',
  '/external-scraping': 'Fresh research gathered from across the web',
};

type NavTheme = 'light' | 'dark';

/**
 * Routes whose content begins on a WHITE surface, so the navbar needs dark ink
 * from the first pixel rather than the white ink every dark product hero wants.
 * Without this a page like /docs renders a white wordmark on white.
 *
 * '/research' is kept here deliberately even though those routes are currently
 * commented out of the registry: it costs nothing while they are off, and
 * re-enabling them without it would silently reintroduce the invisible-wordmark
 * bug this list exists to prevent.
 */
const LIGHT_TOP_ROUTES = ['/docs', '/research'];

function startsAtLightSurface(pathname: string): boolean {
  return LIGHT_TOP_ROUTES.some((r) => pathname.startsWith(r));
}

function darkHeroIsVisible(): boolean {
  const hero = Array.from(document.querySelectorAll('section')).find((section) =>
    Array.from(section.classList).some(
      (className) => className === 'home-hero--photo' || className.endsWith('-hero'),
    ),
  );
  if (!hero) return window.scrollY <= 32;
  return hero.getBoundingClientRect().bottom > 72;
}

const backgroundImageCache = new Map<string, Promise<HTMLImageElement | null>>();
let sampleCanvas: HTMLCanvasElement | null = null;

function loadBackgroundImage(url: string): Promise<HTMLImageElement | null> {
  const cached = backgroundImageCache.get(url);
  if (cached) return cached;
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
  backgroundImageCache.set(url, promise);
  return promise;
}

function sampleImage(image: HTMLImageElement, sourceX: number, sourceY: number): number | null {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  sampleCanvas ??= document.createElement('canvas');
  sampleCanvas.width = 1;
  sampleCanvas.height = 1;
  const context = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  try {
    context.clearRect(0, 0, 1, 1);
    context.drawImage(image, sourceX, sourceY, 1, 1, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
  } catch {
    // A cross-origin or otherwise unreadable asset falls back to CSS colors.
    return null;
  }
}

function sourcePoint(
  rect: DOMRect,
  image: HTMLImageElement,
  pointX: number,
  pointY: number,
  fit: string,
): [number, number] | null {
  const scale =
    fit === 'contain'
      ? Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
      : fit === 'cover'
        ? Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
        : rect.width / image.naturalWidth;
  const renderedWidth = image.naturalWidth * scale;
  const renderedHeight = image.naturalHeight * scale;
  const offsetX = (rect.width - renderedWidth) / 2;
  const offsetY = (rect.height - renderedHeight) / 2;
  const localX = pointX - rect.left - offsetX;
  const localY = pointY - rect.top - offsetY;
  if (localX < 0 || localY < 0 || localX > renderedWidth || localY > renderedHeight) return null;
  return [
    Math.max(0, Math.min(image.naturalWidth - 1, (localX / renderedWidth) * image.naturalWidth)),
    Math.max(0, Math.min(image.naturalHeight - 1, (localY / renderedHeight) * image.naturalHeight)),
  ];
}

async function elementImageLuminance(
  element: Element,
  pointX: number,
  pointY: number,
): Promise<number | null> {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  let image: HTMLImageElement | null = null;
  let fit = 'cover';

  if (element instanceof HTMLImageElement) {
    image = element;
    fit = style.objectFit || 'fill';
  } else {
    const match = style.backgroundImage.match(/url\((['"]?)(.*?)\1\)/i);
    if (match) {
      image = await loadBackgroundImage(new URL(match[2], document.baseURI).href);
      fit = style.backgroundSize === 'contain' ? 'contain' : 'cover';
    }
  }
  if (!image) return null;
  const point = sourcePoint(rect, image, pointX, pointY, fit);
  return point ? sampleImage(image, point[0], point[1]) : null;
}

/** Read a computed RGB/RGBA background as a simple perceived luminance value. */
function colorLuminance(color: string): number | null {
  const match = color.match(/rgba?\(([^)]+)\)/i);
  if (!match) return null;
  const channels = match[1]
    .replace('/', ' ')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (channels.length < 3 || channels.slice(0, 3).some(Number.isNaN)) return null;
  const alpha = channels[3] ?? 1;
  if (alpha <= 0.02) return null;
  const [red, green, blue] = channels;
  return (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
}

/** Find the first real page background behind an element under the floating nav. */
async function backdropLuminanceAt(
  element: Element | null,
  pointX: number,
  pointY: number,
): Promise<number | null> {
  let current = element;
  while (current && current !== document.documentElement) {
    const imageLuminance = await elementImageLuminance(current, pointX, pointY);
    if (imageLuminance !== null) return imageLuminance;
    const background = colorLuminance(window.getComputedStyle(current).backgroundColor);
    if (background !== null) return background;
    current = current.parentElement;
  }
  return colorLuminance(window.getComputedStyle(document.body).backgroundColor);
}

/**
 * Resolve the page surface below the island. This keeps contrast correct on
 * white legal pages, dark product pages, and alternating home sections.
 */
async function readNavTheme(
  nav: HTMLElement,
  previousTheme: NavTheme,
  initialized: boolean,
): Promise<NavTheme> {
  const rect = nav.getBoundingClientRect();
  const x = window.innerWidth / 2;
  const points: Array<[number, number]> = [
    [rect.left + rect.width * 0.12, rect.top + rect.height / 2],
    [rect.left + rect.width * 0.28, rect.top + rect.height / 2],
    [rect.left + rect.width * 0.44, rect.top + rect.height / 2],
    [rect.left + rect.width * 0.56, rect.top + rect.height / 2],
    [rect.left + rect.width * 0.72, rect.top + rect.height / 2],
    [rect.left + rect.width * 0.88, rect.top + rect.height / 2],
    // Keep every sample inside the navbar itself. When Product is open the
    // dropdown begins just below the bar, so sampling there would read the
    // dropdown's glass rather than the actual page behind the navbar.
    [x, rect.top + rect.height / 2],
  ];
  const previousPointerEvents = nav.style.pointerEvents;
  nav.style.pointerEvents = 'none';
  let targets: Array<[Element, number, number]> = [];
  try {
    targets = points.flatMap(([pointX, pointY]) => {
      // `home-hero-image` is intentionally pointer-transparent, so a plain
      // elementFromPoint() returns the dark hero container instead of the
      // actual artwork. Prefer the visual layer underneath the navbar; this
      // keeps the mobile theme from oscillating as the hero finishes loading.
      const layers = document.elementsFromPoint(pointX, pointY);
      const visualLayer = layers.find((layer) => {
        const style = window.getComputedStyle(layer);
        return layer instanceof HTMLImageElement || style.backgroundImage !== 'none';
      });
      const target = visualLayer ?? document.elementFromPoint(pointX, pointY);
      return target ? [[target, pointX, pointY]] : [];
    });
  } finally {
    nav.style.pointerEvents = previousPointerEvents;
  }
  const luminances = (
    await Promise.all(
      targets.map(([target, pointX, pointY]) => backdropLuminanceAt(target, pointX, pointY)),
    )
  ).filter((value): value is number => value !== null);
  if (!luminances.length) return previousTheme;
  const middle = [...luminances].sort((a, b) => a - b)[Math.floor(luminances.length / 2)];
  if (!initialized) return middle > 0.52 ? 'light' : 'dark';
  if (previousTheme === 'light') return middle < 0.42 ? 'dark' : 'light';
  return middle > 0.6 ? 'light' : 'dark';
}

/**
 * Shared top navigation. A full-width, frosted Apple-style bar: logo → home, a
 * "Product" trigger that opens a full-width mega panel (edge to edge, not a
 * narrow box), the main links, and the Sign in / Book a demo actions. The bar
 * adapts its ink and dropdown surface to the page background beneath it.
 *
 * On small screens the inline links collapse behind a hamburger button that
 * expands a full-height drawer holding the Product list, the main links and
 * the account actions.
 */
export function SiteNav() {
  const product = PAGES.filter((p) => p.nav === 'product');
  const main = PAGES.filter((p) => p.nav === 'main');
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [navTheme, setNavTheme] = useState<NavTheme>('dark');
  const scrolledRef = useRef(false);
  const navRef = useRef<HTMLElement>(null);
  const navThemeRef = useRef<NavTheme>('dark');
  const themeInitializedRef = useRef(false);
  const pendingThemeRef = useRef<{ theme: NavTheme; count: number } | null>(null);
  const productCloseTimerRef = useRef<number | null>(null);
  const location = useLocation();
  // Every route starts with a full-bleed hero. Keep the nav out of document
  // flow so that hero media begins at the top and the island sits above it.

  const cancelProductClose = () => {
    if (productCloseTimerRef.current === null) return;
    window.clearTimeout(productCloseTimerRef.current);
    productCloseTimerRef.current = null;
  };
  const closeProduct = () => {
    cancelProductClose();
    setOpen(false);
  };
  const deferProductClose = () => {
    cancelProductClose();
    productCloseTimerRef.current = window.setTimeout(() => {
      productCloseTimerRef.current = null;
      setOpen(false);
    }, 160);
  };

  // Re-evaluate the floating island as the page scrolls across light/dark
  // sections. The rAF guard keeps this cheap during trackpad scrolling.
  useEffect(() => {
    let frame = 0;
    let latestRequest = 0;
    let settleTimer = 0;
    const heroTheme: NavTheme = startsAtLightSurface(location.pathname) ? 'light' : 'dark';
    const updateTheme = () => {
      // Keep the glass transition hysteretic so mobile momentum scrolling
      // cannot bounce the navbar between transparent and frosted states.
      const showGlass =
        window.scrollY > 48 ? true : window.scrollY < 16 ? false : scrolledRef.current;
      if (showGlass !== scrolledRef.current) {
        scrolledRef.current = showGlass;
        setScrolled(showGlass);
      }
      const heroVisible = startsAtLightSurface(location.pathname) || darkHeroIsVisible();
      cancelAnimationFrame(frame);

      // Product heroes are intentionally authored as dark, full-bleed
      // surfaces with white hero copy. Bright artwork (purple, blue, pink)
      // can fool a luminance-only detector into selecting black nav ink, so
      // keep their transparent top state consistently white. Docs is the
      // deliberate light-page exception: its content starts white and needs
      // dark navbar ink immediately. Once the reader scrolls, the normal
      // light/dark detector takes over.
      if (heroVisible) {
        latestRequest += 1;
        pendingThemeRef.current = null;
        themeInitializedRef.current = true;
        navThemeRef.current = heroTheme;
        setNavTheme((current) => (current === heroTheme ? current : heroTheme));
        return;
      }

      const requestId = ++latestRequest;
      frame = requestAnimationFrame(() => {
        if (!navRef.current) return;
        readNavTheme(navRef.current, navThemeRef.current, themeInitializedRef.current).then(
          (theme) => {
            if (requestId !== latestRequest) return;
            if (!themeInitializedRef.current) {
              themeInitializedRef.current = true;
              navThemeRef.current = theme;
              pendingThemeRef.current = null;
              setNavTheme(theme);
              return;
            }
            if (theme === navThemeRef.current) {
              pendingThemeRef.current = null;
              return;
            }
            const pending = pendingThemeRef.current;
            pendingThemeRef.current =
              pending?.theme === theme ? { theme, count: pending.count + 1 } : { theme, count: 1 };
            if (pendingThemeRef.current.count < 3) return;
            navThemeRef.current = theme;
            pendingThemeRef.current = null;
            setNavTheme(theme);
          },
        );
      });
    };
    updateTheme();
    settleTimer = window.setTimeout(updateTheme, 120);
    window.addEventListener('scroll', updateTheme, { passive: true });
    window.addEventListener('resize', updateTheme);
    return () => {
      latestRequest += 1;
      cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      window.removeEventListener('scroll', updateTheme);
      window.removeEventListener('resize', updateTheme);
    };
  }, [location.pathname, open]);

  useEffect(() => {
    return () => {
      if (productCloseTimerRef.current !== null) {
        window.clearTimeout(productCloseTimerRef.current);
      }
    };
  }, []);

  // Close the mega + mobile drawer whenever the route changes (covers every
  // link click inside either one). Done during render via the previous-value
  // pattern rather than an effect, so it applies before paint without the
  // cascading render an effect would cause.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (location.pathname !== lastPath) {
    setLastPath(location.pathname);
    setOpen(false);
    setMenuOpen(false);
  }

  // While the mobile drawer is open: lock body scroll so the page behind it
  // doesn't move, and let Escape close it. The drawer/scrim render outside the
  // header (below) so a document-level key listener is the reliable path.
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <>
      <header
        ref={navRef}
        data-theme={navTheme}
        className={
          'site-nav site-nav--overlay site-nav--hero' +
          (scrolled ? ' is-scrolled' : '') +
          (open ? ' is-open' : '') +
          (menuOpen ? ' is-menu-open' : '')
        }
        onMouseEnter={cancelProductClose}
        onMouseLeave={deferProductClose}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeProduct();
        }}
      >
        <div className="site-nav__inner">
          <NavLink
            to="/"
            className="site-nav__logo"
            aria-label="Vernais home"
            end
            onMouseEnter={closeProduct}
          >
            <img
              className="site-nav__wordmark"
              src="/assets/brand/vernais-logo.png"
              alt="Vernais"
              width={1194}
              height={329}
            />
          </NavLink>

          <nav className="site-nav__links" aria-label="Primary">
            <div
              className={'site-nav__item site-nav__item--menu' + (open ? ' is-open' : '')}
              onMouseEnter={() => {
                cancelProductClose();
                setOpen(true);
              }}
            >
              <button
                type="button"
                className="site-nav__link site-nav__trigger"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => {
                  cancelProductClose();
                  setOpen((v) => !v);
                }}
              >
                Product
                <svg className="site-nav__chev" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path
                    d="M2 3.5 5 6.5 8 3.5"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            {main.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                end={p.end}
                onMouseEnter={closeProduct}
                className={({ isActive }) => 'site-nav__link' + (isActive ? ' is-active' : '')}
              >
                {p.label}
              </NavLink>
            ))}
          </nav>

          <div className="site-nav__right" onMouseEnter={closeProduct}>
            <NavAccount theme={navTheme} />
            <Link to="/book-a-demo" className="site-nav__cta">
              Book a demo
            </Link>
          </div>

          {/* Mobile hamburger — toggles the drawer below. Hidden ≥860px. */}
          <button
            type="button"
            className="site-nav__burger"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="site-nav-mobile"
            onClick={() => {
              closeProduct();
              setMenuOpen((v) => !v);
            }}
          >
            <span className="site-nav__burger-box" aria-hidden="true">
              <span className="site-nav__burger-bar" />
              <span className="site-nav__burger-bar" />
              <span className="site-nav__burger-bar" />
            </span>
          </button>
        </div>
      </header>

      {/* Kept outside the glass island so its backdrop is the actual page,
          rather than the already-filtered navbar backdrop. */}
      <div
        className={'site-nav__mega' + (open ? ' is-open' : '')}
        data-theme={navTheme}
        role="region"
        aria-label="Product menu"
        aria-hidden={!open}
        onMouseEnter={() => {
          cancelProductClose();
          setOpen(true);
        }}
        onMouseLeave={deferProductClose}
      >
        <div className="site-nav__mega-inner">
          <div className="site-nav__mega-intro">
            <span className="site-nav__mega-eyebrow">Platform</span>
            <p className="site-nav__mega-title">One system that replaces your whole stack.</p>
            <Link to="/how-it-works" className="site-nav__mega-link">
              See how it works
              <svg viewBox="0 0 14 10" fill="none" aria-hidden="true">
                <path
                  d="M1 5h11M8.5 1.5 12 5l-3.5 3.5"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </Link>
          </div>

          <div className="site-nav__mega-grid">
            {product.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                className="site-nav__mega-item"
                tabIndex={open ? 0 : -1}
                style={
                  { '--nav-hover-img': `url('/assets/hero-bg${p.path}.jpg')` } as CSSProperties
                }
              >
                <span className="site-nav__mega-name">{p.label}</span>
                <span className="site-nav__mega-desc">{PRODUCT_BLURBS[p.path]}</span>
              </NavLink>
            ))}
          </div>
        </div>
      </div>

      {/* ===== Mobile drawer (shown < 860px) =====
          Rendered outside <header> on purpose: the header's positioning and
          blend layer should not trap this fixed overlay inside the pill. */}
      <div
        id="site-nav-mobile"
        className={'site-nav__mobile' + (menuOpen ? ' is-open' : '')}
        data-theme={navTheme}
        aria-hidden={!menuOpen}
      >
        <nav className="site-nav__mobile-inner" aria-label="Mobile">
          <p className="site-nav__mobile-heading">Product</p>
          <div className="site-nav__mobile-grid">
            {product.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                tabIndex={menuOpen ? 0 : -1}
                className={({ isActive }) =>
                  'site-nav__mobile-product' + (isActive ? ' is-active' : '')
                }
              >
                <span className="site-nav__mobile-product-name">{p.label}</span>
                <span className="site-nav__mobile-product-desc">{PRODUCT_BLURBS[p.path]}</span>
              </NavLink>
            ))}
          </div>

          <p className="site-nav__mobile-heading">Explore</p>
          <div className="site-nav__mobile-links">
            {main.map((p) => (
              <NavLink
                key={p.path}
                to={p.path}
                end={p.end}
                tabIndex={menuOpen ? 0 : -1}
                className={({ isActive }) =>
                  'site-nav__mobile-link' + (isActive ? ' is-active' : '')
                }
              >
                {p.label}
              </NavLink>
            ))}
          </div>

          <div className="site-nav__mobile-actions">
            <NavAccount mobile />
            <Link to="/book-a-demo" className="site-nav__mobile-cta" tabIndex={menuOpen ? 0 : -1}>
              Book a demo
            </Link>
          </div>
        </nav>
      </div>

      {/* Scrim behind the drawer — tap to close. */}
      <div
        className={'site-nav__scrim' + (menuOpen ? ' is-open' : '')}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />
    </>
  );
}
