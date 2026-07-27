'use client';

/* ROUTE ERROR BOUNDARY — the app had NONE, which is why every client throw surfaced as Next's
   last-resort grey string:
       "Application error: a client-side exception has occurred while loading app.vernais.com"
   That message is the *absence* of a boundary, not a component. With no boundary anywhere, one
   throw in any of ~200 client components unmounted the entire tree, showed no reference id, and
   left nothing to retry with — so the real error was swallowed and the report was unactionable.

   THE DOMINANT PRODUCTION CAUSE IS A STALE CHUNK, not a bug in a component. `deploy/deploy.sh`
   used to run `next build` straight over `.next/` while `next start` was still serving it, and
   Next content-hashes every chunk under a fresh random BUILD_ID. So for the length of a build —
   and for every tab already open across a deploy — the browser asks for `/_next/static/...` URLs
   that no longer exist, gets a 404, and throws ChunkLoadError from a lazy `import()`. The deploy
   script now stages + swaps and keeps the previous build's static assets, and this boundary
   recovers the tabs that were already mid-flight.

   Recovery is ONE reload, guarded by sessionStorage so a genuinely broken build can never spin
   in a reload loop (the guard is cleared by AppShell once a boot succeeds). Anything else shows
   the digest, which is greppable in the atmos-app journal to find the true error. */

import { useEffect } from 'react';

const STALE_RX =
  /ChunkLoadError|Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

const RELOAD_GUARD = '__atmos_chunk_reload';
// A reload is only allowed to help if the LAST one was long enough ago to have loaded a new build.
// The guard is a TIMESTAMP, not a flag: AppShell clears the flag on every successful boot, so a
// chunk error thrown by a LAZY import (which happens well after the shell mounts — the exact case
// this recovery exists for) would find a cleared flag every time and reload forever. Storing when
// we last reloaded makes the loop impossible regardless of what clears it.
const RELOAD_COOLDOWN_MS = 60_000;

export default function AppError({ error, reset }) {
  useEffect(() => {
    // Always log — this is the only place the real error is observable in production.
    console.error('[app] client exception', error?.digest, error);
    const stale = STALE_RX.test(`${error?.name || ''} ${error?.message || ''}`);
    if (!stale) return;
    try {
      const last = Number(sessionStorage.getItem(RELOAD_GUARD) || 0);
      if (Date.now() - last < RELOAD_COOLDOWN_MS) return;   // already tried recently — don't loop
      sessionStorage.setItem(RELOAD_GUARD, String(Date.now()));
      location.reload();
    } catch {
      /* storage blocked (private mode / cookie policy) → fall through to the manual button */
    }
  }, [error]);

  const retry = () => {
    try { sessionStorage.removeItem(RELOAD_GUARD); } catch { /* ignore */ }
    reset();
  };

  /* Deliberately INLINE-STYLED with no imports: the failure being recovered from can itself be a
     missing CSS chunk, so this screen must not depend on the app's stylesheets to be readable.
     Colours come from the same `data-theme` variables layout.js sets, with literal fallbacks. */
  return (
    <div
      role="alert"
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
        background: 'var(--bg, #ffffff)',
        color: 'var(--text, #1a1a19)',
        font: '15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      }}
    >
      <div style={{ maxWidth: 460, textAlign: 'center' }}>
        <h1 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }}>
          Something went wrong
        </h1>
        <p style={{ margin: '0 0 20px', opacity: 0.7, fontSize: 14 }}>
          The page hit an unexpected error. Your work is saved — reloading usually fixes it.
        </p>
        <button
          type="button"
          onClick={retry}
          style={{
            padding: '9px 18px',
            borderRadius: 8,
            border: '1px solid var(--border, #dcdad4)',
            background: 'var(--accent, #1a1a19)',
            color: '#fff',
            font: 'inherit',
            fontSize: 14,
            fontWeight: 550,
            cursor: 'pointer',
          }}
        >
          Try again
        </button>
        {error?.digest ? (
          <p style={{ margin: '18px 0 0', opacity: 0.45, fontSize: 12, fontFamily: 'ui-monospace, monospace' }}>
            Reference: {error.digest}
          </p>
        ) : null}
      </div>
    </div>
  );
}
