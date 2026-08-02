#!/usr/bin/env node
/**
 * `npm audit`, with the one advisory we have analysed recorded as a decision instead of as noise.
 *
 * WHY THIS EXISTS. Plain `npm audit` ends every deploy with "2 high severity vulnerabilities", and
 * the only remedy it offers makes the site LESS safe (see the entry below). Two bad things follow
 * from leaving that as-is: the line is alarming and nobody can tell whether it is the known one, and
 * a genuinely new advisory would look exactly the same and be scrolled past.
 *
 * So: anything not listed here fails the check, loudly. Anything listed passes with its reason
 * printed — and stops passing the moment either of two things changes:
 *
 *   · a REAL fix appears (npm starts pointing FORWARD instead of at a downgrade), or
 *   · the review date passes,
 *
 * so an accepted risk cannot quietly become permanent. This is a tripwire, not a mute button.
 *
 * Run: npm run audit:check
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Advisories we have looked at and consciously accepted, each with an expiry. */
const ACCEPTED = [
  {
    ghsa: 'GHSA-qwww-vcr4-c8h2',
    what: 'React Router: RSC Mode CSRF Bypass',
    why: [
      'Needs React Router RSC / framework mode: a server, server actions and @react-router/dev.',
      'This site is a static Vite SPA (createRoot + BrowserRouter + Routes) with none of those,',
      'so the affected code path is not shipped and cannot be reached.',
      'There is also nothing to upgrade to: the range runs to 8.2.0 and no 8.x exists.',
      'npm offers react-router-dom@7.11.0, which is INSIDE GHSA-wrjc-x8rr-h8h6 (open redirect via',
      'a backslash in <Link>/useNavigate) — an issue this site WAS reachable for. Taking that',
      'downgrade would trade a bug we cannot hit for one we could. See SECURITY.md.',
    ],
    reviewBy: '2026-11-01',
  },
];

const accepted = new Map(ACCEPTED.map((a) => [a.ghsa, a]));
const idOf = (url) => (String(url || '').match(/GHSA-[a-z0-9-]+/i) || [''])[0];

function audit() {
  try {
    return JSON.parse(
      execFileSync('npm', ['audit', '--json'], { encoding: 'utf8', maxBuffer: 32e6 }),
    );
  } catch (err) {
    // npm exits non-zero WHEN it finds vulnerabilities — that is the normal path here, and the JSON
    // is still on stdout. Only a genuinely unparseable result is a failure of the check itself.
    const out = err && err.stdout;
    if (out) {
      try {
        return JSON.parse(out);
      } catch {
        /* fall through */
      }
    }
    console.error('audit:check could not run `npm audit --json`:', (err && err.message) || err);
    process.exit(2);
  }
}

const installed = (() => {
  try {
    const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
    const p = (lock.packages || {})['node_modules/react-router-dom'];
    return (p && p.version) || '';
  } catch {
    return '';
  }
})();

/** Is npm now pointing FORWARD (a real fix) rather than at a downgrade? */
function isRealFix(fix) {
  if (!fix || typeof fix !== 'object' || !fix.version || !installed) return false;
  const cmp = (a, b) => {
    const A = a.split('.').map(Number),
      B = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0);
    return 0;
  };
  return cmp(fix.version, installed) > 0;
}

const report = audit();
const vulns = Object.entries(report.vulnerabilities || {});
const unexpected = [];
const seen = new Set();
const stale = [];
const nowFixable = [];

for (const [name, v] of vulns) {
  for (const via of v.via || []) {
    if (typeof via !== 'object') continue; // a string `via` is just "depends on <pkg>"
    const id = idOf(via.url);
    const entry = id && accepted.get(id);
    if (!entry) {
      unexpected.push({ name, id: id || '(no id)', title: via.title, severity: via.severity });
      continue;
    }
    seen.add(id);
    if (isRealFix(v.fixAvailable)) nowFixable.push({ id, to: v.fixAvailable.version });
    if (entry.reviewBy && new Date(entry.reviewBy) < new Date()) stale.push(entry);
  }
}

const totals = (report.metadata && report.metadata.vulnerabilities) || {};
console.log(
  `\nnpm audit: ${totals.total || 0} advisory entries (${totals.high || 0} high, ${totals.critical || 0} critical)\n`,
);

for (const id of seen) {
  const a = accepted.get(id);
  console.log(`  accepted  ${a.ghsa} — ${a.what}`);
  for (const line of a.why) console.log(`            ${line}`);
  console.log(`            review by ${a.reviewBy}\n`);
}

let bad = false;
for (const u of unexpected) {
  bad = true;
  console.error(`  NEW       ${u.id} [${u.severity}] ${u.name} — ${u.title}`);
}
for (const f of nowFixable) {
  bad = true;
  console.error(
    `  FIXABLE   ${f.id} can now be fixed by upgrading to ${f.to} — do that and drop it from ACCEPTED.`,
  );
}
for (const s of stale) {
  bad = true;
  console.error(
    `  EXPIRED   ${s.ghsa} was accepted until ${s.reviewBy}. Re-check it and move the date, or fix it.`,
  );
}

if (bad) {
  console.error(
    '\naudit:check FAILED — the output above is not one of the known, accepted advisories.\n',
  );
  process.exit(1);
}
console.log('audit:check OK — no unexpected advisories.\n');
