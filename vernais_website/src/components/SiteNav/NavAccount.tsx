import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '@/lib/session';

/** The chosen product avatar (rendered identically to the app via @dicebear, dynamically imported so
 *  anonymous visitors never load it), or a black fallback with the user's initial. */
function NavAvatar({
  avatar,
  email,
  name,
}: {
  avatar: string | null;
  email: string;
  name: string;
}) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!avatar) return; // no chosen avatar → the black fallback below (no @dicebear load)
    let live = true;
    import('@/lib/avatars')
      .then((m) => {
        if (live) setSvg(m.avatarSvgString(avatar, email));
      })
      .catch(() => {
        /* keep the black fallback */
      });
    return () => {
      live = false;
    };
  }, [avatar, email]);

  // The `avatar &&` guard means a stale svg from a previous id never shows once avatar clears/changes.
  if (avatar && svg) {
    return (
      <span
        className="site-nav__avatar"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  const initial = (name || email || '?').trim().charAt(0).toUpperCase();
  return (
    <span className="site-nav__avatar site-nav__avatar--black" aria-hidden="true">
      {initial}
    </span>
  );
}

/** The right-hand nav account control. Anonymous → a "Sign in" link (unchanged). Signed in → the user's
 *  real product avatar with a dropdown (Go to Dashboard / Activate, and Sign out). Same session as the
 *  product, so the whole thing feels like one app on one domain. */
export function NavAccount({ mobile = false }: { mobile?: boolean }) {
  const { state, user, logout, productUrl } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // While the session is still resolving, render a neutral placeholder — NOT "Sign in" — so a signed-in
  // user never sees a flash of the login link before their avatar appears.
  if (state === 'loading') {
    return mobile ? null : <span className="site-nav__account-skeleton" aria-hidden="true" />;
  }
  // Signed out → the Sign in link (unchanged).
  if (state === 'anon' || !user) {
    return (
      <Link className={mobile ? 'site-nav__mobile-signin' : 'site-nav__signin'} to="/sign-in">
        Sign in
      </Link>
    );
  }

  const pending = state === 'pending';
  const goDashboard = () => window.location.assign(productUrl);
  const primaryLabel = pending ? 'Activate your account' : 'Go to Dashboard';
  const subLabel = pending ? 'Activation pending' : user.email;

  if (mobile) {
    return (
      <div className="site-nav__mobile-account">
        <div className="site-nav__mobile-me">
          <NavAvatar avatar={user.avatar} email={user.email} name={user.name} />
          <span className="site-nav__mobile-me-text">
            <span className="site-nav__mobile-me-name">{user.name || user.email}</span>
            <span className="site-nav__mobile-me-sub">{subLabel}</span>
          </span>
        </div>
        <button type="button" className="site-nav__mobile-signin" onClick={goDashboard}>
          {primaryLabel}
        </button>
        <button type="button" className="site-nav__mobile-signout" onClick={() => logout()}>
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className={'site-nav__account' + (open ? ' is-open' : '')} ref={ref}>
      <button
        type="button"
        className="site-nav__account-btn"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <NavAvatar avatar={user.avatar} email={user.email} name={user.name} />
      </button>
      {open && (
        <div className="site-nav__menu" role="menu">
          <div className="site-nav__menu-head">
            <span className="site-nav__menu-name">{user.name || user.email}</span>
            <span className="site-nav__menu-sub">{subLabel}</span>
          </div>
          <button
            type="button"
            className="site-nav__menu-item"
            role="menuitem"
            onClick={goDashboard}
          >
            {primaryLabel}
          </button>
          <button
            type="button"
            className="site-nav__menu-item site-nav__menu-item--danger"
            role="menuitem"
            onClick={() => logout()}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
