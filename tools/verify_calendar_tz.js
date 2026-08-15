#!/usr/bin/env node
/*
  GATE: cross-timezone working hours.

      node tools/verify_calendar_tz.js
      node tools/verify_calendar_tz.js --mutate

  `shiftMin` converts minutes on a COLLEAGUE's clock to minutes on the VIEWER's clock. It feeds the
  off-hours hatching in the teams Day view and, more importantly, `workingRanges` →
  AvailabilityPanel's `offHourRanges`, which are merged into the busy set POSTED to the slot
  suggester. Get it wrong and the app confidently proposes meetings inside somebody's night.

  ⚠️ THE FUNCTION IS LIFTED FROM calUtils.js AND EXECUTED, not re-implemented. And it is graded
  against GROUND TRUTH DERIVED INDEPENDENTLY (search for the instant whose `tz` wall clock is the
  input, then ask what the viewer's wall clock reads at that same instant) rather than against a
  table of expected numbers — a table is just the same arithmetic written twice, and would have
  agreed with the bug if it had been transcribed from it.
*/
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'frontend', 'components', 'calendar', 'calUtils.js');
const MUTATE = process.argv.includes('--mutate');

let pass = 0;
const fails = [];
function check(ok, group, msg) {
  if (ok) pass++; else fails.push(`${group}: ${msg}`);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${group} ${msg}`);
}

// ── lift ────────────────────────────────────────────────────────────────────────────────────────
function extractFn(text, name) {
  const m = new RegExp(`^function\\s+${name}\\s*\\(`, 'm').exec(text);
  if (!m) { console.error(`FATAL: function ${name} not found in calUtils.js`); process.exit(2); }
  let i = text.indexOf('{', m.index);
  let depth = 0, inS = '', inC = false, inLC = false, esc = false;
  for (let j = i; j < text.length; j++) {
    const c = text[j], n = text[j + 1];
    if (inLC) { if (c === '\n') inLC = false; continue; }
    if (inC) { if (c === '*' && n === '/') { inC = false; j++; } continue; }
    if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === inS) inS = ''; continue; }
    if (c === '/' && n === '*') { inC = true; j++; continue; }
    if (c === '/' && n === '/') { inLC = true; j++; continue; }
    if (c === '"' || c === "'" || c === '`') { inS = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return text.slice(m.index, j + 1); }
  }
  console.error(`FATAL: unbalanced braces reading ${name}`); process.exit(2);
}

const raw = fs.readFileSync(SRC, 'utf8');
let shiftSrc = extractFn(raw, 'shiftMin');

const MUTATIONS = [
  ['sign_flip', 'return mins + offsetMin;', 'return mins - offsetMin;', 'the original inverted sign'],
  ['drop_shift', 'return mins + offsetMin;', 'return mins;', 'conversion removed entirely'],
  ['no_dst_probe', 'onDate.getMonth()', '0', 'offset resolved against January, ignoring DST'],
];

function build(mutationName) {
  let src = shiftSrc;
  if (mutationName) {
    const row = MUTATIONS.find((r) => r[0] === mutationName);
    const before = src;
    src = src.replace(row[1], row[2]);
    if (src === before) { console.error(`MUTATION '${mutationName}' DID NOT APPLY`); process.exit(2); }
  }
  // `localTz` is a sibling in the module; provide the real one.
  const prelude = `function localTz(){try{return Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){return ''}}\n`;
  // eslint-disable-next-line no-new-func
  return new Function(`${prelude}${src}; return shiftMin;`)();
}

// ── independent ground truth ────────────────────────────────────────────────────────────────────
function wall(instant, tz) {
  const s = new Date(instant).toLocaleString('en-US',
    tz ? { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit' }
       : { hour12: false, hour: '2-digit', minute: '2-digit' });
  const [h, m] = s.split(':').map(Number);
  return ((h % 24) * 60 + m);
}
/** What does the VIEWER's clock read at the instant `tz`'s clock reads `mins` on `onDate`? */
function truth(mins, tz, onDate) {
  const y = onDate.getFullYear(), mo = onDate.getMonth(), d = onDate.getDate();
  for (let g = -14 * 60; g <= 14 * 60; g += 15) {
    const inst = Date.UTC(y, mo, d, 0, 0) + (mins + g) * 60000;
    if (wall(inst, tz) === ((mins % 1440) + 1440) % 1440) return wall(inst, null);
  }
  return null;
}
const norm = (m) => (((m % 1440) + 1440) % 1440);

const ZONES = ['Asia/Kolkata', 'Europe/London', 'America/Los_Angeles', 'Australia/Sydney',
               'UTC', 'Asia/Tokyo', 'America/Sao_Paulo', 'Pacific/Auckland'];
// Dates chosen to straddle both hemispheres' DST: US/EU summer, US/EU winter, and the ~2-week
// window where the EU has switched and the US has not.
const DATES = [[2026, 7, 20], [2026, 0, 15], [2026, 9, 28]];
const TIMES = [0, 9 * 60, 12 * 60, 17 * 60, 23 * 60 + 30];

function run(shiftMin) {
  const g = 'G1 shiftMin';
  let wrong = 0, total = 0;
  const examples = [];
  for (const tz of ZONES) {
    for (const [y, mo, d] of DATES) {
      const day = new Date(y, mo, d);
      for (const t of TIMES) {
        const exp = truth(t, tz, day);
        if (exp === null) continue;
        total++;
        const got = norm(shiftMin(t, tz, day));
        if (got !== exp) { wrong++; if (examples.length < 3) examples.push(`${tz} ${y}-${mo + 1}-${d} ${t}m: got ${got}, truth ${exp}`); }
      }
    }
  }
  check(wrong === 0, g,
    `${total - wrong}/${total} zone×date×time conversions match independently-derived ground truth`
    + (wrong ? ` — e.g. ${examples.join(' | ')}` : ''));
  check(total >= 100, g, `the matrix is real (${total} cases across ${ZONES.length} zones, ${DATES.length} dates)`);

  const g2 = 'G2 identity + degenerate';
  const day = new Date(2026, 7, 20);
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  check(shiftMin(540, local, day) === 540, g2, 'the viewer’s own zone is returned unchanged');
  check(shiftMin(540, '', day) === 540, g2, 'no zone → unchanged (never invents a shift)');
  check(shiftMin(540, 'Not/AZone', day) === 540, g2, 'an unparseable zone falls back to unchanged, does not throw');

  const g3 = 'G3 DST is resolved per date';
  /* ⚠️ THIS ASSERTION WAS WRONG THE FIRST TIME AND THE FAILURE WAS THE TEST'S, NOT THE CODE'S.
     It pinned Europe/London and expected an August-vs-January difference — true only for a viewer
     whose own DST does not move in step. Run from America/New_York it read 240 both times and
     reported a passing implementation as broken, because NY and London shift within a week of each
     other so their DIFFERENCE is constant. The property that actually holds from ANY viewer is that
     at least one zone in the matrix diverges seasonally: the list deliberately mixes no-DST zones
     (UTC, Asia/Kolkata) with northern (Europe/London) and southern (Australia/Sydney) ones, and no
     single viewer can track all three regimes. */
  const seasonal = ZONES.filter((tz) =>
    norm(shiftMin(540, tz, new Date(2026, 7, 20))) !== norm(shiftMin(540, tz, new Date(2026, 0, 15))));
  check(seasonal.length > 0, g3,
    `the offset is resolved against the DATE, not cached — ${seasonal.length} of ${ZONES.length} zones `
    + `convert differently in August than January (${seasonal.slice(0, 3).join(', ') || 'none'})`);
}

if (MUTATE) {
  console.log('MUTATION TABLE — every row must turn the gate RED');
  console.log('='.repeat(74));
  let missed = 0;
  for (const [name, , , why] of MUTATIONS) {
    const fn = build(name);           // build() exits(2) if the mutation did not apply
    pass = 0; fails.length = 0;
    const log = console.log; console.log = () => {};
    let caught;
    try { run(fn); caught = fails.length > 0; }
    catch (e) { caught = true; fails.push(`raised ${e.name}`); }
    console.log = log;
    if (!caught) missed++;
    console.log(`  ${name.padEnd(14)} ${(caught ? 'CAUGHT' : '*** NOT CAUGHT ***').padEnd(20)} ` +
                `${fails.length} failing :: ${why}`);
  }
  console.log('='.repeat(74));
  console.log(`${MUTATIONS.length - missed}/${MUTATIONS.length} mutations caught`);
  process.exit(missed ? 1 : 0);
}

run(build(null));
console.log(`\n${pass} passed, ${fails.length} failed   [node ${process.version}, viewer TZ ${Intl.DateTimeFormat().resolvedOptions().timeZone}]`);
for (const f of fails) console.log('  FAILED: ' + f);
process.exit(fails.length ? 1 : 0);
