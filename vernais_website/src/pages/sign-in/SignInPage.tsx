import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import { useSession } from '@/lib/session';
import './sign-in.css';

/** Sign in — /sign-in · a doorway to the product that reflects your actual account state. The session
 *  (read cross-origin from /api/auth/me) drives which state the page shows:
 *    anon     → not signed in            → "Go to Vernais" (create account / sign in)
 *    pending  → signed in, NOT activated → "activation pending" (finish with the one-time code)
 *    verified → signed in AND activated  → "Go to Dashboard" */
export function SignInPage() {
  useBodyBackground('#000000');

  const { state, user, productUrl } = useSession();
  const email = user?.email || '';

  const goToVernais = () => window.location.assign(productUrl);

  // Per-state hero + card copy (kept dash-free per the site copy rules).
  const hero = {
    loading: { eyebrow: 'Sign in', h1: 'Vernais is invite-only.', sub: 'Checking your session…' },
    anon: {
      eyebrow: 'Sign in',
      h1: 'Vernais is invite-only.',
      sub: 'Create your account on Vernais, then activate it once with the code we sent you.',
    },
    pending: {
      eyebrow: 'Almost there',
      h1: 'Activate your account.',
      sub: 'You are signed in, but your account is pending activation with a one-time invite code.',
    },
    verified: {
      eyebrow: 'Welcome back',
      h1: 'You are all set.',
      sub: 'Your account is active. Jump straight into your workspace.',
    },
  }[state];

  const card = {
    loading: null,
    anon: {
      title: 'Get started on Vernais',
      body: 'Sign in, or create a new account. New accounts activate with a one-time invite code, then you are in for good.',
      cta: 'Go to Vernais',
    },
    pending: {
      title: 'Verification pending',
      body: `You are signed in${email ? ' as ' + email : ''}, but your account is not activated yet. Enter your one-time invite code in Vernais to finish.`,
      cta: 'Activate your account',
    },
    verified: {
      title: 'Your account is active',
      body: `Signed in${email ? ' as ' + email : ''}. Head to your dashboard to pick up where you left off.`,
      cta: 'Go to Dashboard',
    },
  }[state];

  return (
    <>
      <SiteNav />
      <div className="sign-in-root">
        {/* ===== Hero banner ===== */}
        <section className="sign-in-hero" id="top">
          <div className="sign-in-hero-glow" aria-hidden="true" />
          <div className="sign-in-hero-vignette" aria-hidden="true" />
          <div className="sign-in-container sign-in-hero-grid">
            <div className="sign-in-hero-copy">
              <p className="sign-in-eyebrow sign-in-eyebrow--light sign-in-hero-eyebrow">
                {hero.eyebrow}
              </p>
              <h1 className="sign-in-h1">{hero.h1}</h1>
              <p className="sign-in-hero-sub">{hero.sub}</p>
            </div>
          </div>
        </section>

        {/* ===== Doorway to the product (state-aware) ===== */}
        <section className="sign-in-form-sec" id="get-started">
          <div className="sign-in-container">
            <div className="si-cell">
              {state === 'loading' || !card ? (
                <div className="si-card">
                  <div className="si-card-body">
                    <p className="sign-in-sub" style={{ marginTop: 0 }}>
                      Checking your session&hellip;
                    </p>
                  </div>
                </div>
              ) : (
                <div className="si-card">
                  <div className="si-card-head">
                    <span className="si-card-title">{card.title}</span>
                  </div>
                  <div className="si-card-body">
                    <p className="sign-in-sub" style={{ marginTop: 0 }}>
                      {card.body}
                    </p>
                    <button
                      type="button"
                      className="sign-in-btn sign-in-btn--blue si-submit"
                      onClick={goToVernais}
                    >
                      {card.cta}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <p className="si-alt">
              Don&rsquo;t have a code? <a href="mailto:sales@atmosphor.com">Request an invite</a>
              <span className="si-sep">&middot;</span> or <a href="/book-a-demo">book a demo</a>
            </p>
          </div>
        </section>
      </div>
      <Footer />
    </>
  );
}
