import { Link } from 'react-router-dom';
import { PAGES, FOOTER_GROUPS } from '@/pages/registry';
import './Footer.css';

/** Live social profiles (only the accounts that are actually set up). */
const SOCIAL_LINKS: { name: string; href: string; path: string }[] = [
  {
    name: 'LinkedIn',
    href: 'https://www.linkedin.com/company/atmosphor',
    path: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
  },
  {
    name: 'X / Twitter',
    href: 'https://x.com/Atmosphor',
    path: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z',
  },
];

/**
 * Shared site footer, styled to match the marketing (demo home) footer but
 * driven entirely by our page registry. Namespaced under .site-footer so it
 * never collides with the demo page's own embedded footer.
 */
export function Footer() {
  return (
    <footer className="site-footer">
      {/* Oversized brand wordmark, half-faded and clipped where the fade lands —
          the giant logotype that sits above the footer. Decorative only. */}
      <div className="ft-brandmark" aria-hidden="true">
        <div className="ft-brandmark-clip">
          <img
            className="ft-brandmark-img"
            src="/assets/brand/vernais-wordmark.png"
            alt=""
            width={875}
            height={193}
          />
        </div>
      </div>

      <div className="ft-container ft-main">
        <div className="ft-left">
          <Link to="/" className="ft-logo" aria-label="Vernais home">
            <img
              className="ft-wordmark"
              src="/assets/brand/vernais-logo.png"
              alt="Vernais"
              width={1194}
              height={329}
            />
          </Link>
          <div className="ft-tagline">
            <p className="ft-tag1">Company brain</p>
            <p className="ft-tag2">purpose-built</p>
            <p className="ft-tag3">for product teams.</p>
          </div>
          <Link to="/book-a-demo" className="ft-demo-btn">
            Book a demo
          </Link>
        </div>

        <nav className="ft-nav" aria-label="Footer">
          {FOOTER_GROUPS.map((group) => {
            const items = PAGES.filter((p) => p.footer === group);
            if (items.length === 0) return null;
            return (
              <div className="ft-nav-group" key={group}>
                <p className="ft-nav-title">{group}</p>
                {items.map((p) => (
                  <Link key={p.path} className="ft-link" to={p.path}>
                    {p.label}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
      </div>

      <div className="ft-container ft-sub">
        <div className="ft-sub-row">
          <span className="ft-copy">© 2026 Vernais</span>
        </div>
        <div className="ft-sub-row ft-sub-right">
          <Link className="ft-legal-link" to="/terms">
            Terms
          </Link>
          <Link className="ft-legal-link" to="/privacy">
            Privacy
          </Link>
          <div className="ft-social" aria-label="Follow along">
            {SOCIAL_LINKS.map(({ name, href, path }) => (
              <a
                key={name}
                className="ft-social-link"
                href={href}
                target="_blank"
                rel="noreferrer"
                aria-label={name}
                title={name}
              >
                <svg
                  className="ft-social-icon"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d={path} />
                </svg>
              </a>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
