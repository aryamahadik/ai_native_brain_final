import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useSession } from '@/lib/session';

/** Compact account mark: always show the profile's first initial, never an image avatar. */
function NavAvatar({ email, name }: { email: string; name: string }) {
  const initial = (name || email || '?').trim().charAt(0).toUpperCase();
  return (
    <span className="site-nav__avatar site-nav__avatar--black" aria-hidden="true">
      {initial}
    </span>
  );
}

/** The right-hand nav account control. Anonymous → a "Sign in" link. Signed in → the user's initial
 *  with a dynamic glass dropdown (Go to Dashboard / Activate, and Sign out). */
export function NavAccount({
  mobile = false,
  theme = 'dark',
}: {
  mobile?: boolean;
  theme?: 'light' | 'dark';
}) {
  const { state, user, logout, productUrl } = useSession();
  const [open, setOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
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

  useLayoutEffect(() => {
    if (!open || mobile) return;
    const updatePosition = () => {
      const button = buttonRef.current;
      if (!button) return;
      const buttonRect = button.getBoundingClientRect();
      const navRect = button.closest('.site-nav')?.getBoundingClientRect();
      setMenuPosition({
        top: Math.round((navRect?.bottom ?? buttonRect.bottom) + 12),
        right: Math.max(12, Math.round(window.innerWidth - buttonRect.right)),
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, mobile]);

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
          <NavAvatar email={user.email} name={user.name} />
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
        ref={buttonRef}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
      >
        <NavAvatar email={user.email} name={user.name} />
      </button>
      {open &&
        menuPosition &&
        createPortal(
          <div
            ref={menuRef}
            className="site-nav__menu"
            data-theme={theme}
            role="menu"
            style={{ top: menuPosition.top, right: menuPosition.right }}
          >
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
          </div>,
          document.body,
        )}
    </div>
  );
}
