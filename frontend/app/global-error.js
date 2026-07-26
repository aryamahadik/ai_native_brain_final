'use client';

/* ROOT ERROR BOUNDARY — the last line of defence, for a throw in the ROOT LAYOUT itself (where
   app/error.js is not yet mounted and therefore cannot catch anything). Next replaces the whole
   document with this, so it MUST render its own <html>/<body>; it is also the one component that
   can never rely on the app's providers, fonts, or stylesheets existing.

   Without it, a root-layout throw is the same opaque grey "Application error: a client-side
   exception has occurred" the route boundary was added to eliminate. See app/error.js for the
   full root-cause note on the stale-chunk case that dominates in production. */

export default function GlobalError({ error, reset }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
          background: '#ffffff',
          color: '#1a1a19',
          font: '15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
        }}
      >
        <div style={{ maxWidth: 460, textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }}>
            Something went wrong
          </h1>
          <p style={{ margin: '0 0 20px', opacity: 0.7, fontSize: 14 }}>
            The app failed to start. Reloading usually fixes it.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              padding: '9px 18px',
              borderRadius: 8,
              border: '1px solid #dcdad4',
              background: '#1a1a19',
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
      </body>
    </html>
  );
}
