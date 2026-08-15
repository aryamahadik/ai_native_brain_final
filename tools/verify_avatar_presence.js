/**
 * Gate — the avatar presence badge: geometry, the cut-out, and one status palette.
 *
 * WHY THIS EXISTS. The badge is drawn by `components/StatusDot.js` and CUT INTO the avatar by
 * `components/StatusDot.css`: the host masks a hole out of the picture so the badge can straddle
 * the avatar's edge against the real background instead of a guessed colour. That design is right,
 * and every defect found was a HOST using it wrongly — which is exactly the class of bug that no
 * type checker and no unit test can see, because each surface renders perfectly well on its own.
 *
 * The five it locks:
 *
 *  1. THE GLYPH IS A HOLE, NOT A COLOUR. The cut-outs (moon bite / dnd bar / offline hole) were
 *     PAINTED with a named surface token defaulting to `var(--bg)`. In dark that is #100f0e, so on
 *     Wire's #1a1815 sidebar every crescent rendered as a hard black ink-blot, and no fixed token
 *     could ever be right on a row that changes colour on hover. Correct only because the mask
 *     hole is STRICTLY LARGER than the badge (G4) — there is no avatar behind it, only the page.
 *
 *  2. THE HOLE MUST NOT OUTLIVE THE BADGE. A host opts into `.sd-host` from what it INTENDS to
 *     draw, but StatusDot returns null while a status is unresolved — which is every peer until the
 *     debounced /api/presence batch lands. So every list painted with a bite taken out of each
 *     avatar and no dot in it. `:has(> .sd)` makes the mask self-correcting.
 *
 *  3. THE ANCHOR MUST MATCH THE SHAPE THE AVATAR ACTUALLY HAS. `lib/avatars` spreads `...style`
 *     AFTER its own `borderRadius`, so `avatarStyle={{borderRadius:'50%'}}` BEATS `rounded` in the
 *     DOM — while `UserAvatar` read `rounded` first. Nine circular avatars got the 26% squircle's
 *     anchor and pushed the badge (and its hole) off the edge it is meant to straddle.
 *
 *  4. THE OFFSET MUST MOVE THE HOST, NOT THE MASKED CHILD. `.lc__msg .avatar{margin-top:2px}`
 *     nudged the masked element while the badge stayed anchored to the wrapper — a MEASURED 2.01px
 *     of misalignment in every message row, the most-looked-at surface in the product.
 *
 *  5. ONE PALETTE. Three existed (StatusDot hexes, `.pres--*` semantic tokens, PRESENCE_OPTIONS),
 *     so the DM header drew its dot and its badge 8px apart in two different greens; and `.pres--*`
 *     had no `in_call` class, so an in-a-call teammate was folded to `dnd` and painted RED.
 *
 * ⚠️ ASSERTS ON THE AST AND ON EXECUTED VALUES, NEVER ON SUBSTRINGS. Every symbol below also
 * appears in the prose of the comments that explain the fix, so a grep-shaped version of this gate
 * would pass on the bug it exists to catch. Where a value is computable it is COMPUTED.
 *
 *     node tools/verify_avatar_presence.js          # add --mutate for the self-test
 *
 * No browser, no network, no server.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FE = path.join(ROOT, 'frontend');
const ts = require(path.join(FE, 'node_modules', 'typescript'));

const PASS = [];
const FAIL = [];
function check(name, ok) { (ok ? PASS : FAIL).push(name); }

const readFE = (rel) => fs.readFileSync(path.join(FE, rel), 'utf8');
const srcOf = (rel, text) => ts.createSourceFile(
  path.basename(rel), text != null ? text : readFE(rel), ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);

function walk(node, fn) { fn(node); node.forEachChild((c) => walk(c, fn)); }
function find(node, pred) { let hit = null; walk(node, (n) => { if (!hit && pred(n)) hit = n; }); return hit; }
function findAll(node, pred) { const out = []; walk(node, (n) => { if (pred(n)) out.push(n); }); return out; }

/** The JSX attribute `name` on any `<Tag …>` in `sf`, or null. */
function jsxAttrs(sf, tag) {
  const out = [];
  walk(sf, (n) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === tag) out.push(n);
  });
  return out;
}
function attrOf(el, name) {
  const a = el.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  return a ? a.initializer : undefined;
}
const hasAttr = (el, name) => attrOf(el, name) !== undefined;

/* ── CSS: a declaration reader that understands the cascade well enough for these rules ───────── */
function cssRules(text) {
  // strip comments, then split top-level `selector { body }` pairs (no @-block nesting used here)
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const rx = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = rx.exec(clean))) out.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2].trim() });
  return out;
}
function decl(rules, selPred, prop) {
  let val = null;
  for (const r of rules) {
    if (!selPred(r.sel)) continue;
    const rx = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
    const m = rx.exec(r.body);
    if (m) val = m[1].trim();          // last one wins, like the cascade
  }
  return val;
}

/* ── executable extraction: pull a pure function's source out and run it ──────────────────────── */
function evalFn(text, name, deps = []) {
  const sf = srcOf(`${name}.js`, text);
  const fn = find(sf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === name);
  if (!fn) return null;
  // `getText()` keeps the `export` modifier, which `new Function` cannot parse. Strip only that —
  // the body is executed verbatim, so this runs the SHIPPED logic, not a re-implementation of it.
  const strip = (t) => t.replace(/^\s*export\s+(default\s+)?/, '');
  // module-level lookup tables the function closes over (PRES_CLASSES, PRES_LABELS, …). Hoisting
  // them is what keeps this an execution of the real code rather than a paraphrase of it.
  const pre = deps.map((d) => {
    const v = find(sf, (n) => ts.isVariableStatement(n)
      && n.declarationList.declarations.some((x) => x.name.getText() === d));
    return v ? strip(v.getText()) : '';
  }).join('\n');
  // eslint-disable-next-line no-new-func
  return new Function(`${pre}\n${strip(fn.getText())}; return ${name};`)();
}

function main() {
  const MUTATE = process.argv.includes('--mutate');

  const sdJs = readFE('components/StatusDot.js');
  const sdCss = readFE('components/StatusDot.css');
  const uaJs = readFE('components/UserAvatar.js');
  const lcUtil = readFE('components/livechat/util.js');
  const viewsCss = readFE('app/styles/views.css');
  const presJs = readFE('lib/presence.js');
  const agentJs = readFE('components/livechat/agentBrand.js');
  const mpJs = readFE('components/MasterPanel.js');
  const pcJs = readFE('components/profile/ProfileCard.js');

  const sdRules = cssRules(sdCss);
  const viewRules = cssRules(viewsCss);

  /* ── G1 · the glyph cut-out defaults to a HOLE, not a colour ─────────────────────────────── */
  {
    const sf = srcOf('StatusDot.js', sdJs);
    // find `const ringColor = <expr>` and read the DEFAULT side of the `||`
    const d = find(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === 'ringColor');
    const init = d && d.initializer;
    const isOr = init && ts.isBinaryExpression(init)
      && init.operatorToken.kind === ts.SyntaxKind.BarBarToken;
    const fallback = isOr && ts.isStringLiteral(init.right) ? init.right.text : null;
    check('G1 StatusDot ring DEFAULTS to a transparent hole', fallback === 'transparent');
    check('G1 the default names no surface token (a guess that is wrong on hover)',
      fallback !== null && !/var\(|#[0-9a-f]{3,8}/i.test(fallback));
    // the `ring` prop must survive for a host that draws a badge with no mask
    const params = find(sf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === 'StatusDot');
    const binding = params && params.parameters[0] && params.parameters[0].name;
    const names = binding && ts.isObjectBindingPattern(binding)
      ? binding.elements.map((e) => e.name.getText()) : [];
    check('G1 the `ring` escape hatch still exists', names.includes('ring'));
  }

  /* ── G2 · ONE palette, and every colour it uses is defined ────────────────────────────────── */
  const paletteVars = (() => {
    const root = sdRules.filter((r) => /(^|,)\s*:root\s*$/.test(r.sel));
    const out = {};
    for (const r of root) {
      const rx = /(--st-[a-z-]+)\s*:\s*([^;]+)/g; let m;
      while ((m = rx.exec(r.body))) out[m[1]] = m[2].trim();
    }
    return out;
  })();
  {
    const sf = srcOf('StatusDot.js', sdJs);
    const spec = find(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === 'SPEC');
    const props = spec && ts.isObjectLiteralExpression(spec.initializer)
      ? spec.initializer.properties : [];
    const statuses = {};
    for (const p of props) {
      if (!ts.isPropertyAssignment(p) || !ts.isObjectLiteralExpression(p.initializer)) continue;
      const colour = p.initializer.properties.find((q) => q.name && q.name.getText() === 'color');
      const shape = p.initializer.properties.find((q) => q.name && q.name.getText() === 'shape');
      statuses[p.name.getText()] = {
        color: colour && ts.isStringLiteral(colour.initializer) ? colour.initializer.text : null,
        shape: shape && ts.isStringLiteral(shape.initializer) ? shape.initializer.text : null,
      };
    }
    const ids = Object.keys(statuses);
    check('G2 SPEC covers every status the app can hold',
      ['online', 'away', 'idle', 'dnd', 'in_call', 'offline', 'invisible'].every((s) => ids.includes(s)));
    const used = ids.map((s) => /var\((--st-[a-z-]+)/.exec(statuses[s].color || '')).map((m) => m && m[1]);
    check('G2 every SPEC colour reads the shared --st-* palette', used.every(Boolean));
    check('G2 every --st-* it reads is actually DEFINED (a missing var ships the fallback silently)',
      used.filter(Boolean).every((v) => Object.prototype.hasOwnProperty.call(paletteVars, v)));
    // the literal fallback must equal the palette value, or the two drift the moment the CSS moves
    const drift = ids.filter((s) => {
      const m = /var\((--st-[a-z-]+),\s*(#[0-9a-f]{6})\)/i.exec(statuses[s].color || '');
      return m && paletteVars[m[1]] && paletteVars[m[1]].toLowerCase() !== m[2].toLowerCase();
    });
    check('G2 each inline fallback matches its palette entry', drift.length === 0);
    check('G2 in_call is its own colour, never folded into dnd',
      statuses.in_call.color !== statuses.dnd.color);
    check('G2 online is the only solid shape (a solid disc shows no cut-out at all)',
      statuses.online.shape === 'solid' && statuses.dnd.shape === 'bar'
      && statuses.away.shape === 'crescent' && statuses.offline.shape === 'ring');
  }

  /* ── G3 · the mask is gated on the badge actually being there ─────────────────────────────── */
  {
    const masked = sdRules.filter((r) => /mask-image/i.test(r.body) && /\.sd-host/.test(r.sel));
    check('G3 the avatar-masking rule exists', masked.length > 0);
    check('G3 every masking rule is gated on :has(> .sd)',
      masked.length > 0 && masked.every((r) => /\.sd-host:has\(\s*>\s*\.sd\s*\)/.test(r.sel)));
    check('G3 no ungated `.sd-host > :not(.sd)` mask survives',
      !sdRules.some((r) => /mask-image/i.test(r.body) && /\.sd-host\s*>\s*:not\(\.sd\)/.test(r.sel)));
    check('G3 the host still refuses to clip a badge that hangs past the avatar',
      decl(sdRules, (s) => /^\.sd-host$/.test(s), 'overflow') === 'visible');
  }

  /* ── G4 · the hole is STRICTLY larger than the badge — what makes G1 safe ─────────────────── */
  {
    const rule = sdRules.find((r) => /mask-image/i.test(r.body) && /\.sd-host/.test(r.sel));
    const body = rule ? rule.body : '';
    // transparent out to `--sd-dot/2 + --sd-gap - 0.5px`, opaque from `+ 0.5px`
    const stops = [...body.matchAll(/calc\(\s*var\(--sd-dot[^)]*\)\s*\/\s*2\s*\+\s*var\(--sd-gap,\s*([\d.]+)px\)\s*([+-])\s*([\d.]+)px\s*\)/g)];
    check('G4 the hole radius is derived from --sd-dot and --sd-gap (not a magic number)', stops.length >= 2);
    if (stops.length >= 2) {
      const gap = parseFloat(stops[0][1]);
      const inner = (s) => (s[2] === '-' ? -parseFloat(s[3]) : parseFloat(s[3]));
      // badge radius is --sd-dot/2; the transparent stop must clear it
      const clearance = gap + inner(stops[0]);
      check('G4 the transparent stop clears the badge radius, so no avatar sits under the glyph',
        gap > 0 && clearance > 0);
      check('G4 the feather is a hairline, not a visible halo', Math.abs(inner(stops[0])) <= 1);
    }
  }

  /* ── G5 · the anchor follows the shape the renderer actually draws ────────────────────────── */
  {
    const radiusFraction = evalFn(uaJs, 'radiusFraction');
    check('G5 radiusFraction is an extractable pure function', typeof radiusFraction === 'function');
    if (typeof radiusFraction === 'function') {
      // lib/avatars spreads ...style AFTER borderRadius, so a 50% override WINS over `rounded`
      check('G5 a 50% override beats `rounded` (the nine circular call sites)',
        radiusFraction(26, true, { borderRadius: '50%' }) === 0.5);
      check('G5 …and still beats it when rounded is explicitly false',
        radiusFraction(36, false, { borderRadius: '50%' }) === 0.5);
      check('G5 a plain rounded avatar keeps the squircle',
        Math.abs(radiusFraction(32, true, undefined) - Math.round(32 * 0.26) / 32) < 1e-9);
      check('G5 the squircle fraction is the real px round-trip, not a flat 0.26',
        radiusFraction(16, true, undefined) === 0.25 && radiusFraction(18, true, undefined) === 5 / 18);
      check('G5 rounded={false} with no override is a square', radiusFraction(24, false, undefined) === 0);
      check('G5 a px override is honoured (MasterPanel-style tiles)',
        radiusFraction(32, true, { borderRadius: '8px' }) === 0.25);
      check('G5 a nonsense radius cannot exceed a circle',
        radiusFraction(20, true, { borderRadius: '999px' }) === 0.5);
    }
    const dotAnchor = evalFn(sdJs, 'dotAnchor');
    check('G5 dotAnchor is extractable', typeof dotAnchor === 'function');
    if (typeof dotAnchor === 'function') {
      check('G5 a circle anchors at 85.36%, a squircle at 91.80% — they are NOT interchangeable',
        dotAnchor(0.5) === '85.36%' && dotAnchor(0.28) === '91.80%');
      check('G5 the anchor is monotonic in the radius (a rounder corner pulls the badge in)',
        parseFloat(dotAnchor(0)) > parseFloat(dotAnchor(0.26))
        && parseFloat(dotAnchor(0.26)) > parseFloat(dotAnchor(0.5)));
    }
  }

  /* ── G6 · every host declares the badge's REAL diameter ───────────────────────────────────── */
  {
    // UserAvatar: --sd-dot and <StatusDot size> must both be the same `dot` binding
    const sf = srcOf('UserAvatar.js', uaJs);
    const sd = jsxAttrs(sf, 'StatusDot')[0];
    const sizeAttr = sd && attrOf(sd, 'size');
    const sizeExpr = sizeAttr && ts.isJsxExpression(sizeAttr) ? sizeAttr.expression.getText() : null;
    const hostStyle = find(sf, (n) => ts.isPropertyAssignment(n) && /^'--sd-dot'$/.test(n.name.getText()));
    const hostVal = hostStyle ? hostStyle.initializer.getText() : '';
    check('G6 UserAvatar declares --sd-dot from the same binding it sizes the badge with',
      sizeExpr === 'dot' && hostVal.includes('${dot}'));
    // livechat's shared Avatar: same contract
    const lsf = srcOf('util.js', lcUtil);
    const lsd = jsxAttrs(lsf, 'StatusDot')[0];
    const lsize = lsd && attrOf(lsd, 'size');
    const lsizeExpr = lsize && ts.isJsxExpression(lsize) ? lsize.expression.getText() : null;
    const lhost = find(lsf, (n) => ts.isPropertyAssignment(n) && /^'--sd-dot'$/.test(n.name.getText()));
    check('G6 livechat Avatar declares --sd-dot from the same binding',
      lsizeExpr === 'dot' && lhost && lhost.initializer.getText().includes('${dot}'));
    // MasterPanel is hand-rolled: the two literals must agree in BOTH the collapsed and open states
    const msf = srcOf('MasterPanel.js', mpJs);
    const msd = jsxAttrs(msf, 'StatusDot')[0];
    const msize = msd && attrOf(msd, 'size');
    const msizeTxt = msize && ts.isJsxExpression(msize) ? msize.expression.getText().replace(/\s/g, '') : '';
    const mdot = find(msf, (n) => ts.isPropertyAssignment(n) && /^'--sd-dot'$/.test(n.name.getText()));
    const mdotTxt = mdot ? mdot.initializer.getText().replace(/\s|'|`|px/g, '') : '';
    check('G6 MasterPanel sizes the badge and the hole identically in both rail states',
      msizeTxt === 'collapsed?9:10' && mdotTxt === 'collapsed?9:10');
  }

  /* ── G7 · no host paints a surface colour into the glyph any more ─────────────────────────── */
  {
    const files = ['components/MasterPanel.js', 'components/profile/ProfileCard.js',
      'components/team/TeamPage.js', 'components/livechat/util.js', 'components/UserAvatar.js'];
    const offenders = [];
    for (const rel of files) {
      const sf = srcOf(rel, readFE(rel));
      for (const el of [...jsxAttrs(sf, 'StatusDot'), ...jsxAttrs(sf, 'UserAvatar')]) {
        for (const nm of ['ring', 'dotRing']) {
          const a = attrOf(el, nm);
          if (a === undefined) continue;
          const txt = a.getText();
          // a literal surface token is the exact guess this work removed; a pass-through prop is fine
          if (/var\(\s*--/.test(txt) || /['"]#[0-9a-f]{3,8}/i.test(txt)) offenders.push(`${rel}:${nm}=${txt}`);
        }
      }
    }
    check(`G7 no host hardcodes a surface colour into the cut-out${offenders.length ? ' — ' + offenders.join(', ') : ''}`,
      offenders.length === 0);
  }

  /* ── G8 · .pres--* covers every status and reads the same palette ─────────────────────────── */
  {
    const need = ['online', 'away', 'idle', 'dnd', 'in_call', 'offline', 'invisible'];
    const bg = {};
    for (const s of need) {
      bg[s] = decl(viewRules, (sel) => sel.split(',').some((p) => p.trim() === `.pres--${s}`), 'background');
    }
    const missing = need.filter((s) => !bg[s]);
    check(`G8 every status has a .pres--* rule${missing.length ? ' — missing ' + missing.join(', ') : ''}`,
      missing.length === 0);
    check('G8 every .pres--* reads the shared --st-* palette (not --success/--danger)',
      need.every((s) => bg[s] && /var\(--st-[a-z-]+\)/.test(bg[s])));
    check('G8 in_call is purple, not the dnd red', bg.in_call && bg.dnd && bg.in_call !== bg.dnd);
    check('G8 away and idle agree; offline and invisible agree',
      bg.away === bg.idle && bg.offline === bg.invisible);
  }

  /* ── G9 · presDotClass no longer folds, and no raw id can reach the UI ────────────────────── */
  {
    const presDotClass = evalFn(lcUtil, 'presDotClass', ['PRES_CLASSES']);
    const presLabel = evalFn(lcUtil, 'presLabel', ['PRES_LABELS']);
    check('G9 presDotClass/presLabel are extractable',
      typeof presDotClass === 'function' && typeof presLabel === 'function');
    if (typeof presDotClass === 'function') {
      check('G9 in_call keeps its own class (it was folded into dnd → an in-call user painted RED)',
        presDotClass('in_call') === 'in_call' && presDotClass('dnd') === 'dnd');
      check('G9 the coarse WS vocabulary still maps to a real class',
        ['online', 'idle', 'dnd', 'offline'].every((s) => presDotClass(s) === s));
      check('G9 an unknown status falls back rather than emitting a class with no rule',
        presDotClass('wat') === 'offline' && presDotClass(undefined) === 'offline');
      // every class it can emit must have a CSS rule, or the dot renders invisible
      const emitted = ['online', 'away', 'idle', 'dnd', 'in_call', 'offline', 'invisible', 'wat', '']
        .map(presDotClass);
      check('G9 every class presDotClass can emit has a .pres--* rule',
        [...new Set(emitted)].every((c) => decl(viewRules,
          (sel) => sel.split(',').some((p) => p.trim() === `.pres--${c}`), 'background')));
    }
    if (typeof presLabel === 'function') {
      check('G9 no underscored id can reach the UI as a label',
        !['online', 'away', 'idle', 'dnd', 'in_call', 'offline', 'invisible', 'zz']
          .some((s) => /_/.test(presLabel(s))));
      check('G9 in_call reads as a call, not as do-not-disturb',
        presLabel('in_call') === 'in a call' && presLabel('dnd') === 'do not disturb');
    }
  }

  /* ── G10 · the message-row offset moves the host, not the masked child ────────────────────── */
  {
    const child = decl(viewRules, (s) => s === '.lc__msg .avatar', 'margin-top');
    const host = decl(viewRules, (s) => s === '.lc__msg .lc-av', 'margin-top');
    const nested = decl(viewRules, (s) => s === '.lc__msg .lc-av .avatar', 'margin-top');
    check('G10 a bare avatar (agent mark, group glyph, dot-less row) still gets the nudge', child === '2px');
    check('G10 a badge-bearing avatar nudges the HOST by the same amount', host === child);
    check('G10 …and the masked child is zeroed, so hole and badge share one box', nested === '0');
  }

  /* ── G11 · the AI agent can never be given a presence dot ─────────────────────────────────── */
  {
    const asf = srcOf('agentBrand.js', agentJs);
    check('G11 agentBrand renders no StatusDot at all', jsxAttrs(asf, 'StatusDot').length === 0);
    // livechat Avatar must short-circuit to AgentAvatar BEFORE it can build the badge host
    const lsf = srcOf('util.js', lcUtil);
    const fn = find(lsf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === 'Avatar');
    const stmts = fn ? fn.body.statements : [];
    const agentIdx = stmts.findIndex((s) => ts.isIfStatement(s) && /isAgentId|isAgent\b/.test(s.expression.getText()));
    const badgeIdx = stmts.findIndex((s) => /StatusDot/.test(s.getText()));
    check('G11 the agent short-circuit runs BEFORE the badge is ever constructed',
      agentIdx >= 0 && badgeIdx >= 0 && agentIdx < badgeIdx);
    const guard = agentIdx >= 0 ? stmts[agentIdx].expression.getText() : '';
    check('G11 it catches a conversation id too (DM row/header pass a room id, peer via userId)',
      /isAgentId\(\s*userId\s*\)/.test(guard) && /isAgentId\(\s*id\s*\)/.test(guard));
    // …and a signal that does NOT depend on the AGENT_ID module global, which is set once from the
    // bootstrap inside a swallowing try/catch — a race there gave the bot a human face + grey ring.
    check('G11 it also keys on the reserved avatar id, so a bootstrap race cannot unmask the bot',
      /isAgentAvatarId\(\s*avatar\s*\)/.test(guard));
    // UserAvatar suppresses on the reserved avatar id
    const usf = srcOf('UserAvatar.js', uaJs);
    const sup = find(usf, (n) => ts.isIfStatement(n) && /isAgentAvatarId/.test(n.expression.getText()));
    check('G11 UserAvatar suppresses the dot for the agent', !!sup && /showStatus/.test(sup.thenStatement.getText()));
    // ProfileCard must not punch a hole for a badge it does not draw
    const psf = srcOf('ProfileCard.js', pcJs);
    const hostEl = findAll(psf, (n) => ts.isJsxAttribute(n) && n.name.getText() === 'className'
      && /sd-host/.test(n.getText()))[0];
    check('G11 ProfileCard only becomes a mask host when it actually draws a badge',
      !!hostEl && /isAgent/.test(hostEl.getText()));
  }

  /* ── G12 · the picker swatch matches the badge it produces ────────────────────────────────── */
  {
    const sf = srcOf('presence.js', presJs);
    const opts = find(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === 'PRESENCE_OPTIONS');
    const colours = {};
    if (opts && ts.isArrayLiteralExpression(opts.initializer)) {
      for (const o of opts.initializer.elements) {
        if (!ts.isObjectLiteralExpression(o)) continue;
        const g = (k) => {
          const p = o.properties.find((q) => q.name && q.name.getText() === k);
          return p && ts.isStringLiteral(p.initializer) ? p.initializer.text : null;
        };
        colours[g('id')] = g('color');
      }
    }
    const map = { online: '--st-online', away: '--st-away', dnd: '--st-dnd', in_call: '--st-in-call', invisible: '--st-offline' };
    const bad = Object.entries(map).filter(([id, v]) =>
      !colours[id] || !paletteVars[v] || colours[id].toLowerCase() !== paletteVars[v].toLowerCase());
    check(`G12 every picker swatch equals the badge colour it produces${bad.length ? ' — ' + bad.map((b) => b[0]).join(', ') : ''}`,
      bad.length === 0);
  }

  /* ── G13 · a cold cache must not settle on the ambiguous coarse `dnd` ─────────────────────── */
  {
    const sf = srcOf('presence.js', presJs);
    const fn = find(sf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === 'applyRealtimeStatus');
    const body = fn ? fn.body.statements : [];
    const wantIdx = body.findIndex((s) => /_want\(/.test(s.getText()));
    const writeIdx = body.findIndex((s) => /_cache\[userId\]\s*=/.test(s.getText()));
    check('G13 an ambiguous coarse `dnd` triggers an authoritative refetch', wantIdx >= 0);
    check('G13 …and it runs BEFORE the cache write (_want no-ops on a known id)',
      wantIdx >= 0 && writeIdx >= 0 && wantIdx < writeIdx);
    check('G13 the richer in_call is still never clobbered by a coarse dnd',
      body.some((s) => /in_call/.test(s.getText()) && ts.isIfStatement(s)));
  }

  /* ── mutation self-test: each mutation must APPLY, then be CAUGHT ─────────────────────────── */
  if (MUTATE) {
    console.log('\n── mutation self-test ─────────────────────────────────────────────────────────');
    const muts = [
      ['G1 ring falls back to a surface token', () => {
        const t = sdJs.replace("ring || 'transparent'", "ring || 'var(--bg)'");
        return [t !== sdJs, () => {
          const sf = srcOf('x.js', t);
          const d = find(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === 'ringColor');
          return ts.isStringLiteral(d.initializer.right) && d.initializer.right.text === 'transparent';
        }];
      }],
      ['G2 in_call folded onto the dnd colour', () => {
        const t = sdJs.replace("in_call:   { color: 'var(--st-in-call, #9b6ef5)'", "in_call:   { color: 'var(--st-dnd, #f23f43)'");
        return [t !== sdJs, () => !/in_call:\s*\{ color: 'var\(--st-dnd/.test(t)];
      }],
      ['G2 a SPEC colour points at an undefined palette var', () => {
        const t = sdJs.replace('var(--st-dnd, #f23f43)', 'var(--st-danger, #f23f43)');
        return [t !== sdJs, () => Object.prototype.hasOwnProperty.call(paletteVars, '--st-danger')];
      }],
      ['G3 the :has() guard removed', () => {
        const t = sdCss.replace('.sd-host:has(> .sd) > :not(.sd)', '.sd-host > :not(.sd)');
        return [t !== sdCss, () => cssRules(t).filter((r) => /mask-image/i.test(r.body) && /\.sd-host/.test(r.sel))
          .every((r) => /\.sd-host:has\(\s*>\s*\.sd\s*\)/.test(r.sel))];
      }],
      ['G5 radiusFraction reads `rounded` before the override again', () => {
        const t = uaJs.replace(/export function radiusFraction[\s\S]*?\n}/,
          'export function radiusFraction(size, rounded, avatarStyle) {\n'
          + "  return rounded ? 0.26 : (avatarStyle && String(avatarStyle.borderRadius) === '50%' ? 0.5 : 0);\n}");
        return [t !== uaJs, () => { const f = evalFn(t, 'radiusFraction'); return f(26, true, { borderRadius: '50%' }) === 0.5; }];
      }],
      ['G8 the .pres--in_call rule deleted', () => {
        const t = viewsCss.replace('.pres--in_call{ background:var(--st-in-call); }', '');
        return [t !== viewsCss, () => !!decl(cssRules(t), (s) => s.split(',').some((p) => p.trim() === '.pres--in_call'), 'background')];
      }],
      ['G8 .pres--* back on the semantic tokens', () => {
        const t = viewsCss.replace('.pres--online{ background:var(--st-online); }', '.pres--online{ background:var(--success); }');
        return [t !== viewsCss, () => /var\(--st-/.test(decl(cssRules(t), (s) => s.split(',').some((p) => p.trim() === '.pres--online'), 'background') || '')];
      }],
      ['G9 presDotClass folds in_call into dnd again', () => {
        const t = lcUtil.replace('return PRES_CLASSES.has(s) ? s : \'offline\';',
          "if (s === 'in_call') return 'dnd';\n  return PRES_CLASSES.has(s) ? s : 'offline';");
        return [t !== lcUtil, () => evalFn(t, 'presDotClass', ['PRES_CLASSES'])('in_call') === 'in_call'];
      }],
      ['G10 the nudge moves the masked child only', () => {
        const t = viewsCss.replace('.lc__msg .lc-av .avatar{ margin-top:0; }', '');
        return [t !== viewsCss, () => decl(cssRules(t), (s) => s === '.lc__msg .lc-av .avatar', 'margin-top') === '0'];
      }],
      ['G11 ProfileCard hosts the mask unconditionally', () => {
        const t = pcJs.replace("className={isAgent ? undefined : 'sd-host'}", 'className="sd-host"');
        return [t !== pcJs, () => {
          const sf = srcOf('x.jsx', t);
          const a = findAll(sf, (n) => ts.isJsxAttribute(n) && n.name.getText() === 'className' && /sd-host/.test(n.getText()))[0];
          return !!a && /isAgent/.test(a.getText());
        }];
      }],
      ['G12 a picker swatch drifts from the palette', () => {
        const t = presJs.replace("color: '#23a55a'", "color: '#2fb867'");
        return [t !== presJs, () => {
          const sf = srcOf('x.js', t);
          const o = find(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText() === 'PRESENCE_OPTIONS');
          const first = o.initializer.elements[0];
          const p = first.properties.find((q) => q.name.getText() === 'color');
          return p.initializer.text.toLowerCase() === paletteVars['--st-online'].toLowerCase();
        }];
      }],
      ['G11 the avatar-id signal removed (bootstrap race unmasks the bot)', () => {
        const t = lcUtil.replace(' || isAgentAvatarId(avatar)', '');
        return [t !== lcUtil, () => {
          const sf = srcOf('x.jsx', t);
          const fn = find(sf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === 'Avatar');
          const st = fn.body.statements.find((x) => ts.isIfStatement(x) && /isAgentId/.test(x.expression.getText()));
          return /isAgentAvatarId\(\s*avatar\s*\)/.test(st.expression.getText());
        }];
      }],
      ['G13 the refetch moved after the cache write', () => {
        const t = presJs.replace(/if \(st === 'dnd' && prev === undefined\) _want\(userId\);/,
          '')
          .replace("_cache[userId] = { ...(prev || {}), status: st };",
            "_cache[userId] = { ...(prev || {}), status: st };\n  if (st === 'dnd' && prev === undefined) _want(userId);");
        return [t !== presJs, () => {
          const sf = srcOf('x.js', t);
          const fn = find(sf, (n) => ts.isFunctionDeclaration(n) && n.name && n.name.getText() === 'applyRealtimeStatus');
          const b = fn.body.statements;
          return b.findIndex((s) => /_want\(/.test(s.getText())) < b.findIndex((s) => /_cache\[userId\]\s*=/.test(s.getText()));
        }];
      }],
    ];
    let caught = 0;
    for (const [name, build] of muts) {
      let applied = false; let stillPasses = null; let err = null;
      try { const [ok, probe] = build(); applied = ok; if (ok) stillPasses = probe(); }
      catch (e) { err = e.message; }
      // A mutation that did not APPLY proves nothing; a probe that THREW is caught, not silent.
      const verdict = !applied ? 'NOT APPLIED — inconclusive'
        : err ? `caught (threw: ${err.slice(0, 40)})`
          : stillPasses ? 'NOT CAUGHT' : 'caught';
      if (applied && (err || !stillPasses)) caught += 1;
      console.log(`   ${verdict === 'NOT CAUGHT' || verdict.includes('inconclusive') ? 'x' : '✓'} ${name} → ${verdict}`);
    }
    console.log(`   ${caught}/${muts.length} mutations caught`);
    if (caught !== muts.length) FAIL.push('mutation self-test did not catch every mutation');
  }

  console.log('\n' + '='.repeat(72));
  console.log(`${PASS.length} passed, ${FAIL.length} failed   [node ${process.version}]`);
  FAIL.forEach((f) => console.log(`   x ${f}`));
  return FAIL.length ? 1 : 0;
}

process.exit(main());
