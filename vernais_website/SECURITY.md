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

## Known `npm audit` output — do not "fix" it by downgrading

`npm audit` reports **GHSA-qwww-vcr4-c8h2** (React Router, "RSC Mode CSRF Bypass") against
`react-router-dom@7.18.2`, and offers `npm audit fix --force` to install `7.11.0`.

**Do not take that suggestion.** It trades an advisory we are not exposed to for one we are:

- The RSC advisory needs React Router's **RSC / framework mode** — a server, server actions and
  `@react-router/dev`. This site is a static Vite SPA: `createRoot` + `BrowserRouter` + `Routes`,
  no server, no loaders or actions, no RSC entry point. The affected code path does not ship.
  There is no fixed release: the advisory range runs to 8.2.0 and 7.18.2 is the newest published.
- `7.11.0` sits inside **GHSA-wrjc-x8rr-h8h6** (open redirect via a backslash in `<Link>` /
  `useNavigate`), which we *were* exposed to. `src/lib/useSpaLinks.ts` is a document-level click
  handler, and its old "starts with `/` but not `//`" test admitted `/\evil.com` — one leading
  slash, not `//`, and it resolves to `https://evil.com`.

That call site now resolves each href with the URL parser and navigates only when the result is
same-origin, so the redirect is closed in our own code as well as in the library. Re-check this note
if a React Router release ever clears both advisories.
