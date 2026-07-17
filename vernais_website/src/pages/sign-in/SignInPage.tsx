import { useState } from 'react';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import './sign-in.css';

/** Sign in — /sign-in · single invite code screen, invite-only access. */
export function SignInPage() {
  useBodyBackground('#000000');

  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Please enter your invite code.');
      return;
    }
    setError('');
    setSubmitted(true);
  };

  const reset = () => {
    setCode('');
    setError('');
    setSubmitted(false);
  };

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
              <p className="sign-in-eyebrow sign-in-eyebrow--light sign-in-hero-eyebrow">Sign in</p>
              <h1 className="sign-in-h1">Vernais is invite-only.</h1>
              <p className="sign-in-hero-sub">Enter your invite code to get to your workspace.</p>
            </div>
          </div>
        </section>

        {/* ===== Invite code section ===== */}
        <section className="sign-in-form-sec" id="invite">
          <div className="sign-in-container">
            <div className="si-cell">
              {submitted ? (
                <div className="si-card si-confirm">
                  <div className="si-confirm-check" aria-hidden="true">
                    &#10003;
                  </div>
                  <h2 className="sign-in-h2">Code accepted.</h2>
                  <p className="sign-in-sub">
                    Redirecting you to your workspace with code <b>{code.trim()}</b>.
                  </p>
                  <button
                    type="button"
                    className="sign-in-btn sign-in-btn--outline"
                    onClick={reset}
                  >
                    Use a different code
                  </button>
                </div>
              ) : (
                <div className="si-card">
                  <div className="si-card-head">
                    <span className="si-card-title">Enter your invite code</span>
                  </div>
                  <form className="si-card-body" onSubmit={handleSubmit}>
                    <label className="sign-in-field">
                      <span className="sign-in-field-label">Invite code</span>
                      <input
                        className="sign-in-input"
                        type="text"
                        name="invite-code"
                        autoComplete="off"
                        autoFocus
                        placeholder="e.g. VERNAIS-4F82K"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </label>

                    {error && <p className="si-error">{error}</p>}

                    <button type="submit" className="sign-in-btn sign-in-btn--blue si-submit">
                      Continue
                    </button>
                  </form>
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
