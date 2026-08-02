# Security policy

## Reporting a vulnerability

If you believe you have found a security vulnerability in the Vernais website or in
Atmosphor infrastructure, please report it privately to **admin@atmosphor.com**.

Please include:

- a description of the issue and its potential impact,
- steps to reproduce, and
- any relevant URLs, requests, or screenshots.

Do not open a public issue for security reports. We will acknowledge your report
and keep you updated on the resolution.

## Dependency advisories

`npm audit` reports **zero vulnerabilities**, and `npm run audit:check` fails the build on any new
one. Run it before pushing; `npm run verify` covers typecheck, lint, format, tests and build.

### Why there is no router dependency

The site has its own ~200-line router (`src/lib/router.tsx`) instead of `react-router-dom`. That was
a security decision, not a preference. Two live advisories covered `6.0.0 - 7.17.0` (open redirect
via a backslash in `<Link>` / `useNavigate`) and `7.12.0 - 8.2.0` (RSC-mode CSRF). Their union is
every published version, so **no release satisfied both** — and the downgrade `npm audit fix --force`
recommended was measured to report **nine** advisories, including an XSS and several DoS, before
pointing back at the version it came from.

The reason advisories kept landing is that a static marketing site was carrying an application
framework. React Router v7 ships server rendering, RSC mode, data routers, loaders, actions and a
manifest endpoint; this site uses 25 hardcoded routes, one `:param`, and no server. Every recent
advisory was in a code path the site never executed. Removing the dependency removed the exposure,
and took ~38 kB off the vendor bundle.

If a router with real routing needs is ever required, use a maintained one — do not grow that file.

### The open redirect that was real

`src/lib/useSpaLinks.ts` is a document-level click handler that turns internal anchors into SPA
navigations. Its old test was `startsWith('/') && !startsWith('//')`, which admitted `/\evil.com`:
one leading slash, not `//`, and browsers normalise the backslash so it resolves to
`https://evil.com`. It now resolves each href with the URL parser and navigates only when the result
is same-origin, and `navigateTo` in the router applies the same rule — so an off-site target can
never be pushed into history from either path.
