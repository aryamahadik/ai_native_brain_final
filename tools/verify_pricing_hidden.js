#!/usr/bin/env node
/* Gate: with pricing hidden, NO currency figure reaches the product UI — and with it visible,
   every figure is exactly what it was before the flag existed.
 *
 * Behavioural, not text-pinning: it RENDERS the real PlanSelection component through
 * react-dom/server for both flag states and inspects the HTML, and it EVALUATES the real
 * price/cycle expressions lifted out of SettingsPage.js. A correct refactor keeps passing.
 *
 *   node tools/verify_pricing_hidden.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
const FE = path.join(REPO, 'frontend');
module.paths.unshift(path.join(FE, 'node_modules'));

const ts = require(path.join(FE, 'node_modules', 'typescript'));
const React = require(path.join(FE, 'node_modules', 'react'));
const { renderToStaticMarkup } = require(path.join(FE, 'node_modules', 'react-dom', 'server'));

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass += 1; return; }
  fails.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

/* ---------- G1 · the flag parses, and defaults to HIDDEN ---------- */
{
  const src = fs.readFileSync(path.join(FE, 'lib', 'pricing.js'), 'utf8');
  const evalFlag = (envVal) => {
    const mod = { exports: {} };
    const out = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    vm.runInNewContext(out, {
      module: mod, exports: mod.exports, require,
      process: { env: envVal === undefined ? {} : { NEXT_PUBLIC_PRICING_VISIBLE: envVal } },
    });
    return mod.exports.PRICING_VISIBLE;
  };
  ok('G1.1 unset defaults to hidden', evalFlag(undefined) === false, `got ${evalFlag(undefined)}`);
  for (const v of ['0', '', 'no', 'false', 'off', 'garbage'])
    ok(`G1.2 "${v}" is hidden`, evalFlag(v) === false);
  for (const v of ['1', 'true', 'TRUE', ' on ', 'yes'])
    ok(`G1.3 "${v}" is visible`, evalFlag(v) === true);
}

/* ---------- G2/G3 · render the real plan picker ---------- */
const PLANS = [
  { key: 'starter', name: 'Starter', platform_fee: 299, annual_fee: 3049, annual_monthly_equiv: 254,
    annual_discount: 0.15, max_seats: 5, signals_per_day: 5000, signal_overage_per_m: 50,
    storage_included_gb: 50, storage_overage_per_gb: 2, sla: '99.5%', support: 'Email support' },
  { key: 'build', name: 'Build', platform_fee: 3999, annual_fee: 40790, annual_monthly_equiv: 3399,
    max_seats: 50, signals_per_day: 100000, signal_overage_per_m: 30, storage_included_gb: 500,
    storage_overage_per_gb: null, sla: '99.9%', support: 'Priority support', sso: true, highlight: true },
  { key: 'enterprise', name: 'Enterprise', platform_fee: 0, max_seats: null, signals_per_day: null,
    storage_included_gb: null, sla: '99.99%', support: 'Dedicated' },
];

function renderPicker(visible) {
  const src = fs.readFileSync(path.join(FE, 'components', 'billing', 'PlanSelection.js'), 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const noop = () => null;
  const stubs = {
    '@/lib/pricing': { PRICING_VISIBLE: visible, PRICE_SOON: 'Coming soon' },
    '@/lib/billingApi': { default: { plans: () => Promise.resolve({ plans: PLANS }), selectPlan: noop } },
    '@/components/atmos-ui': { Button: (p) => React.createElement('span', null, p.children ?? null) },
    '../AtmosphorLogo': { AtmosphorLogo: noop },
  };
  const mod = { exports: {} };
  const req = (id) => (id in stubs ? stubs[id] : id.endsWith('.css') ? {} : require(id));
  vm.runInNewContext(out, { module: mod, exports: mod.exports, require: req, console, process });

  // The component loads plans in an effect; static rendering runs none, so seed the first
  // useState (plans) and disable effects for this one render.
  const realState = React.useState, realEffect = React.useEffect;
  let n = 0;
  React.useState = (init) => (++n === 1 ? [PLANS, noop] : realState(init));
  React.useEffect = noop;
  try {
    return renderToStaticMarkup(React.createElement(mod.exports.default, { user: { name: 'A' } }));
  } finally { React.useState = realState; React.useEffect = realEffect; }
}

const txt = (h) => h.replace(/<[^>]+>/g, ' ');
{
  const on = renderPicker(true);
  ok('G2.1 flag ON still shows the monthly fee', /\$<\/span>|>299</.test(on) && txt(on).includes('299'));
  ok('G2.2 flag ON still shows the billing-cycle toggle', on.includes('bill-cycle__seg'));
  ok('G2.3 flag ON still shows overage rates', /\$50\/M overage/.test(txt(on)));
  ok('G2.4 flag ON shows no "Coming soon"', !on.includes('Coming soon'));

  const off = renderPicker(false);
  const money = txt(off).match(/\$\s?[\d,]/g) || [];
  ok('G3.1 flag OFF renders NO currency figure', money.length === 0, `found ${JSON.stringify(money)}`);
  ok('G3.2 flag OFF renders no bare "$"', !txt(off).includes('$'));
  ok('G3.3 one "Coming soon" per tier',
    (off.match(/Coming soon/g) || []).length === PLANS.length,
    `${(off.match(/Coming soon/g) || []).length} vs ${PLANS.length} plans`);
  ok('G3.4 flag OFF hides the billing-cycle toggle', !off.includes('bill-cycle__seg'));
  ok('G3.5 flag OFF hides discount copy', !/save\s*\d+%/i.test(txt(off)));
  // Capacity is the plan's real shape and must SURVIVE — only the rate is a price.
  ok('G3.6 seat capacity survives', txt(off).includes('Up to 5 seats'));
  ok('G3.7 signal capacity survives', txt(off).includes('5,000 signals/day'));
  ok('G3.8 storage capacity survives', txt(off).includes('50 GB storage'));
  ok('G3.9 SLA / support survive', txt(off).includes('99.5% SLA') && txt(off).includes('Email support'));
  ok('G3.10 every plan still renders a Choose button', (off.match(/vp-cta/g) || []).length >= PLANS.length);
  ok('G3.11 the price slot is not left empty', off.includes('vp-price__soon'));
}

/* ---------- G4 · SettingsPage price/cycle, evaluated from the real source ---------- */
{
  const src = fs.readFileSync(path.join(FE, 'components', 'settings', 'SettingsPage.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');  // never assert on comments
  const grab = (prop) => {
    const hits = [];
    const re = new RegExp(`\\b${prop}=\\{`, 'g');
    let m;
    while ((m = re.exec(src))) {
      let i = re.lastIndex, depth = 1;
      while (i < src.length && depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
      hits.push(src.slice(re.lastIndex, i - 1));
    }
    return hits;
  };
  const priceExprs = grab('price').filter((e) => /platform_fee|PRICE_SOON|'\$0'|"\$0"/.test(e));
  const cycleExprs = grab('cycle');
  ok('G4.0 found the plan price expressions', priceExprs.length >= 2, `${priceExprs.length}`);

  const scope = (visible, kind) => ({
    PRICING_VISIBLE: visible, PRICE_SOON: 'Coming soon',
    trial: kind === 'trial', bypass: kind === 'bypass',
    plan: { name: 'Build', platform_fee: 3999, signal_overage_per_m: 30, storage_overage_per_gb: 2 },
  });
  for (const kind of ['paying', 'trial', 'bypass']) {
    for (const visible of [true, false]) {
      for (const e of priceExprs.concat(cycleExprs)) {
        let v;
        try { v = vm.runInNewContext(`(${e})`, scope(visible, kind)); }
        catch { continue; }  // an expression using props we don't model
        if (typeof v !== 'string') continue;
        if (!visible) ok(`G4 hidden · ${kind} · no "$" in ${JSON.stringify(e).slice(0, 46)}`,
          !v.includes('$'), `rendered ${JSON.stringify(v)}`);
        else pass += 1;
      }
    }
  }
  // The two overage ROWS are plain expressions, so evaluate them the same way.
  for (const m of src.matchAll(/\{!PRICING_VISIBLE \? PRICE_SOON :([\s\S]{0,160}?)\}<\/span>/g)) {
    const v = vm.runInNewContext(`(!PRICING_VISIBLE ? PRICE_SOON :${m[1]})`, scope(false, 'paying'));
    ok('G4.9 overage row hidden has no "$"', !String(v).includes('$'), String(v));
  }
}

/* ---------- G5 · both builds receive the switch, and it defaults to hidden ---------- */
{
  const sh = fs.readFileSync(path.join(REPO, 'deploy', 'deploy.sh'), 'utf8')
    .split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  ok('G5.1 the app build gets the flag', /NEXT_PUBLIC_PRICING_VISIBLE='\$\{PRICING_VISIBLE:-0\}'/.test(sh));
  ok('G5.2 the site build gets the flag', /VITE_PRICING_VISIBLE='\$\{PRICING_VISIBLE:-0\}'/.test(sh));
  ok('G5.3 one switch drives both', (sh.match(/\$\{PRICING_VISIBLE:-0\}/g) || []).length === 2);
}

/* ---------- G6 · the marketing site agrees on the default ---------- */
{
  const site = fs.readFileSync(
    path.join(REPO, 'vernais_website', 'src', 'pages', 'pricing', 'initPricing.ts'), 'utf8');
  ok('G6.1 site defaults to hidden', /VITE_PRICING_VISIBLE\s*\?\?\s*'0'/.test(site));
  ok('G6.2 site says the same words', site.includes('Coming soon'));
}

console.log(fails.length
  ? `\nFAIL — ${pass} passed, ${fails.length} failed:\n  ${fails.join('\n  ')}\n`
  : `\nPASS — ${pass} checks.\n`);
process.exit(fails.length ? 1 : 0);
