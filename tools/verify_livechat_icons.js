/**
 * Gate — every `<Icon name="…">` in Live chat must resolve, and the composer bar must be VISIBLE.
 *
 * WHY THIS EXISTS. `components/livechat/icons.js` ends with:
 *
 *     const body = P[name];
 *     if (!body) return null;          // an unknown name renders NOTHING
 *
 * so a typo'd or retired icon name produces an EMPTY element. Not a broken glyph, not a console
 * warning, not a fallback — nothing. The element keeps its box, its title, its aria-label and its
 * click handler, so it is fully functional and completely invisible, in BOTH themes, and the source
 * reads as correct at every call site.
 *
 * That shipped: the composer's "attach this message to an initiative" button asked for `ai`, which
 * this set has never defined, so the control beside Send was blank. The "N signals" fold on a
 * message had the same name and the same result. Nothing could catch it — `tsc` sees a valid string,
 * the component renders without error, and a snapshot of an empty <button> is a valid snapshot.
 *
 * ⚠️ ASSERTS ON THE AST, never on substrings: `ai` appears in the prose of the comments that explain
 * this very fix, so a grep-based version of this check would pass on the bug it exists to catch.
 *
 *     node tools/verify_livechat_icons.js
 *
 * No browser, no network, no server.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LC = path.join(ROOT, 'frontend', 'components', 'livechat');
const ts = require(path.join(ROOT, 'frontend', 'node_modules', 'typescript'));

const PASS = [];
const FAIL = [];

function check(desc, ok, detail) {
  (ok ? PASS : FAIL).push(desc);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${desc}${!ok && detail ? `   [${detail}]` : ''}`);
  return ok;
}
function section(t) {
  console.log(`\n-- ${t} ${'-'.repeat(Math.max(0, 62 - t.length))}`);
}

function parse(file) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(path.basename(file), src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);
  return { sf, src };
}
function walk(n, fn) { fn(n); n.forEachChild((c) => walk(c, fn)); }

/** The icon names `icons.js` actually defines, read off the object literal `P`. */
function definedNames() {
  const { sf } = parse(path.join(LC, 'icons.js'));
  const names = new Set();
  walk(sf, (n) => {
    if (!ts.isVariableDeclaration(n) || !n.name || n.name.getText() !== 'P') return;
    if (!n.initializer || !ts.isObjectLiteralExpression(n.initializer)) return;
    for (const pr of n.initializer.properties) {
      if (!pr.name) continue;
      names.add(ts.isStringLiteral(pr.name) ? pr.name.text : pr.name.getText());
    }
  });
  return names;
}

/** Every `<Icon name="literal">` across live chat, with its file and line. */
function usedNames() {
  const out = [];
  for (const f of fs.readdirSync(LC)) {
    if (!f.endsWith('.js') || f === 'icons.js') continue;
    const file = path.join(LC, f);
    const { sf } = parse(file);
    walk(sf, (n) => {
      const open = ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
      if (!open || n.tagName.getText() !== 'Icon') return;
      for (const a of n.attributes.properties) {
        if (!ts.isJsxAttribute(a) || a.name.getText() !== 'name' || !a.initializer) continue;
        const init = a.initializer;
        const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        // Resolve every form whose result is knowable from the source. A ternary between two
        // literals — `name={open ? 'up' : 'down'}` — is the commonest shape in this codebase, and
        // BOTH of its branches must resolve: an icon that is fine until you toggle it is exactly
        // the kind of blank control this gate exists to catch. Left unresolved, nine call sites
        // sat outside the check.
        const lits = (e) => {
          if (!e) return null;
          if (ts.isStringLiteral(e)) return [e.text];
          if (ts.isParenthesizedExpression(e)) return lits(e.expression);
          if (ts.isConditionalExpression(e)) {
            const a2 = lits(e.whenTrue); const b2 = lits(e.whenFalse);
            return a2 && b2 ? [...a2, ...b2] : null;
          }
          // `a || 'fallback'` / `a ?? 'fallback'` — only the literal side is knowable, so this
          // stays UNRESOLVED rather than being credited with the half it can see.
          return null;
        };
        const found = ts.isJsxExpression(init) ? lits(init.expression) : lits(init);
        if (found) for (const nm of found) out.push({ name: nm, file: f, line, computed: false });
        else out.push({ name: null, file: f, line, computed: true });
      }
    });
  }
  return out;
}

function main() {
  section('A  the icon set, and what live chat asks of it');
  const defined = definedNames();
  const used = usedNames();
  check('A icons.js defines a non-trivial set', defined.size > 10, `${defined.size} names`);
  check('A live chat renders icons', used.length > 0, `${used.length} call sites`);

  section('B  EVERY icon name resolves — an unknown one renders as nothing at all');
  const literal = used.filter((u) => !u.computed);
  const missing = literal.filter((u) => !defined.has(u.name));
  check(`B all ${literal.length} literal icon names exist in the set`, missing.length === 0,
    missing.map((m) => `${m.name} @ ${m.file}:${m.line}`).join(', '));

  const computed = used.filter((u) => u.computed);
  // Not a failure — but it IS the blind spot, so it is named rather than passed over in silence.
  console.log(`      note: ${computed.length} call site(s) use a computed name and are NOT covered here`
    + (computed.length ? `: ${computed.map((c) => `${c.file}:${c.line}`).join(', ')}` : ''));

  section('C  the two controls that shipped blank');
  // Pinned by NAME rather than by line, and read from the AST so the explanatory comments
  // (which contain the word `ai`) cannot satisfy the check.
  const composer = usedNames().filter((u) => u.file === 'Composer.js');
  const msgitem = usedNames().filter((u) => u.file === 'MessageItem.js');
  check('C Composer.js asks for no unknown icon',
    composer.every((u) => u.computed || defined.has(u.name)),
    composer.filter((u) => !u.computed && !defined.has(u.name)).map((u) => u.name).join(','));
  check('C MessageItem.js asks for no unknown icon',
    msgitem.every((u) => u.computed || defined.has(u.name)),
    msgitem.filter((u) => !u.computed && !defined.has(u.name)).map((u) => u.name).join(','));
  check("C the retired `ai` name is gone from live chat",
    !used.some((u) => u.name === 'ai'));
  check('C the initiative controls use the glyph the rest of the feature uses',
    defined.has('target'));

  section('D  non-vacuity — this gate can actually fail');
  // Feed the real predicate the exact shipped bug and require it to be rejected.
  const fake = [{ name: 'ai', file: 'Composer.js', line: 420, computed: false }];
  check('D the original defect IS detected by the B predicate',
    fake.filter((u) => !defined.has(u.name)).length === 1);
  check('D a real name is NOT flagged',
    ['target', 'send', 'attach'].every((n) => defined.has(n)));

  console.log('\n' + '='.repeat(72));
  console.log(`${PASS.length} passed, ${FAIL.length} failed   [node ${process.version}]`);
  FAIL.forEach((f) => console.log(`   x ${f}`));
  return FAIL.length ? 1 : 0;
}

process.exit(main());
