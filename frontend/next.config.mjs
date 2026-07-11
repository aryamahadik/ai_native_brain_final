/** @type {import('next').NextConfig} */

// Content-Security-Policy for the authenticated SPA. Restrictive on the directives
// that can't break normal app behavior (framing, plugins, base-uri) and permissive
// where the app genuinely needs it: cross-origin API + WebSockets (connect-src),
// data-URI avatars (img-src), inline styles, and srcDoc widget iframes.
const isProd = process.env.NODE_ENV === 'production';

// Next.js ships inline hydration scripts (needs 'unsafe-inline' until CSP is moved to
// per-request nonces via middleware). 'unsafe-eval' is ONLY needed by dev HMR — a
// production build uses no eval() — so it is dropped in prod to remove that XSS sink.
const scriptSrc = isProd
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";

const csp = [
  "default-src 'self'",
  scriptSrc,
  // The app uses inline style props throughout.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  // Cross-origin backend API + livechat WebSocket + dev HMR.
  "connect-src 'self' https: http: ws: wss:",
  // Sandboxed srcDoc widget iframes render under blob:/data:.
  "frame-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Ignored by browsers over plain HTTP (localhost dev); enforced once served over HTTPS.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const nextConfig = {
  reactStrictMode: true,
  // Root tracing at this app dir (a stray lockfile in $HOME otherwise misleads Next)
  outputFileTracingRoot: import.meta.dirname,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
