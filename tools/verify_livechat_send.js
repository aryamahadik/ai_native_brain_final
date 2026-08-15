/**
 * Gate — a Live chat / Wire send must not leave the message sitting in the composer.
 *
 * WHY THIS EXISTS. `Composer.doSend` clears the textarea optimistically and then does:
 *
 *     const sent = await onSend({...});
 *     if (!sent) { restoreDraft(); return; }
 *
 * so the handler's RETURN VALUE is a contract, not decoration: truthy means "it posted, drop the
 * draft", falsy means "keep the draft so the user does not lose their text". `LiveChatPage.onSend`
 * implements that contract deliberately — `return saved` on success, `return null` on a rejected
 * send, with a comment saying so.
 *
 * Both call sites broke it, in the two different ways it can be broken:
 *   ChatArea.js    wrapped it as `onSend={(m) => { onSend(m); }}` — calls it correctly and DISCARDS
 *                  the value, so `await` resolved to undefined on EVERY send.
 *   ComposeView.js `await api.sendMessage(...)` with no `return` at all — same result, on the first
 *                  message of a new conversation.
 * In both cases the message POSTED and the composer then put the text back, which reads to a user
 * as "sending does nothing". A wrapper that discards a promise is invisible to `tsc` (the value is
 * legitimately ignorable) and to any test that only asserts the message arrived — the message DID
 * arrive. Only the draft's fate was wrong, so only a check aimed at the return value can see it.
 *
 * ⚠️ This asserts on the AST, never on substrings: every symbol below also appears in the prose of
 * the comments that explain the fix, so a grep-based version of this gate would pass on the bug.
 *
 *     node tools/verify_livechat_send.js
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

function check(desc, ok, detail) {
  (ok ? PASS : FAIL).push(desc);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${desc}${!ok && detail ? `   [${detail}]` : ''}`);
  return ok;
}
function section(t) {
  console.log(`\n-- ${t} ${'-'.repeat(Math.max(0, 64 - t.length))}`);
}

function parse(rel) {
  const p = path.join(FE, rel);
  const src = fs.readFileSync(p, 'utf8');
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);
  const diags = sf.parseDiagnostics || [];
  if (diags.length) {
    check(`${rel} parses`, false, ts.flattenDiagnosticMessageText(diags[0].messageText, ' '));
    return null;
  }
  return { sf, src };
}

function walk(node, fn) {
  fn(node);
  node.forEachChild((c) => walk(c, fn));
}

/** The `onSend={...}` attribute on a <Composer .../> element, as an AST node. */
function composerOnSendAttr(sf) {
  let found = null;
  walk(sf, (n) => {
    const isOpen = ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
    if (!isOpen) return;
    if (n.tagName.getText() !== 'Composer') return;
    for (const a of n.attributes.properties) {
      if (ts.isJsxAttribute(a) && a.name.getText() === 'onSend') found = a.initializer;
    }
  });
  return found;
}

/** Every `return` inside a function, excluding returns belonging to nested functions. */
function ownReturns(fnNode) {
  const out = [];
  const visit = (n) => {
    if (n !== fnNode && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n))) return;
    if (ts.isReturnStatement(n)) out.push(n);
    n.forEachChild(visit);
  };
  visit(fnNode);
  return out;
}

/**
 * Returns that carry a value the Composer would read as SUCCESS.
 *
 * ⚠️ Not merely `r.expression` — `return null` has one. An earlier version of this gate counted it,
 * so deleting the real success-path return still passed: the failure return alone satisfied the
 * check. Mutation M2 is what exposed that, and it is the same vacuous-check shape the gate is
 * written to catch. A success return must be neither `null` nor `undefined`.
 */
function truthyReturns(fnNode) {
  return ownReturns(fnNode).filter((r) => {
    if (!r.expression) return false;
    if (r.expression.kind === ts.SyntaxKind.NullKeyword) return false;
    if (ts.isIdentifier(r.expression) && r.expression.text === 'undefined') return false;
    return true;
  });
}

function findVarFn(sf, name) {
  let fn = null;
  walk(sf, (n) => {
    if (!ts.isVariableDeclaration(n) || !n.name || n.name.getText() !== name || !n.initializer) return;
    let init = n.initializer;
    // `useCallback(async (…) => {…}, deps)` — unwrap to the function it wraps.
    if (ts.isCallExpression(init) && init.arguments.length) init = init.arguments[0];
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
  });
  return fn;
}

function main() {
  section('A  the contract holds at its source (LiveChatPage.onSend)');
  const page = parse('components/livechat/LiveChatPage.js');
  if (page) {
    const fn = findVarFn(page.sf, 'onSend');
    if (check('A LiveChatPage defines onSend', !!fn)) {
      const rets = ownReturns(fn);
      const ok = truthyReturns(fn);
      const explicitNull = rets.some(
        (r) => r.expression && r.expression.kind === ts.SyntaxKind.NullKeyword,
      );
      check('A it returns a value on the success path', ok.length >= 1, `${ok.length} success-returns`);
      check('A it returns an explicit null on the failure path (not a bare return)', explicitNull);
    }
  }

  section('B  ChatArea must PASS THE HANDLER THROUGH, not wrap-and-discard');
  const area = parse('components/livechat/ChatArea.js');
  if (area) {
    const attr = composerOnSendAttr(area.sf);
    if (check('B <Composer> receives an onSend prop', !!attr)) {
      const expr = ts.isJsxExpression(attr) ? attr.expression : attr;
      const isIdent = expr && ts.isIdentifier(expr);
      check('B it is the handler itself, not a wrapper', !!isIdent, expr ? expr.getText().slice(0, 70) : '?');
      // If someone reintroduces a wrapper, it is only acceptable when it RETURNS the call.
      if (expr && ts.isArrowFunction(expr)) {
        const body = expr.body;
        const returnsIt = !ts.isBlock(body) || ownReturns(expr).some((r) => !!r.expression);
        check('B a wrapper (if reintroduced) must return the inner call', returnsIt,
          'block-bodied arrow with no value-return discards the promise');
      }
    }
  }

  section('C  ComposeView.onSend must answer the same contract');
  const cv = parse('components/livechat/ComposeView.js');
  if (cv) {
    const fn = findVarFn(cv.sf, 'onSend');
    if (check('C ComposeView defines onSend', !!fn)) {
      const rets = ownReturns(fn);
      const ok = truthyReturns(fn);
      check('C it returns a value on the success path', ok.length >= 1, `${ok.length} success-returns`);
      check('C the guard clause returns falsy, so the draft survives a no-op send',
        rets.some((r) => !r.expression || r.expression.kind === ts.SyntaxKind.NullKeyword));

      // ⚠️ The reason this check is here: `sending.current = false` used to sit AFTER the
      // try/catch. Adding a `return` inside the try — which fixing the bug requires — would skip
      // it and latch the guard true, so every later send is refused by the function's first line.
      // The fix is only correct if the reset moved into a `finally`.
      let inFinally = false;
      walk(fn, (n) => {
        if (!ts.isTryStatement(n) || !n.finallyBlock) return;
        walk(n.finallyBlock, (m) => {
          if (
            ts.isBinaryExpression(m) &&
            m.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            m.left.getText().replace(/\s/g, '') === 'sending.current'
          ) inFinally = true;
        });
      });
      check('C the `sending` guard is released in a finally, so a return cannot latch it', inFinally);
    }
  }

  section('D  non-vacuity — this gate can actually fail');
  // Prove the B predicate distinguishes the two shapes, using the exact bug text.
  const bug = ts.createSourceFile('t.jsx', 'const X = () => <Composer onSend={(m) => { onSend(m); }} />;',
    ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);
  const good = ts.createSourceFile('t.jsx', 'const X = () => <Composer onSend={onSend} />;',
    ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);
  const shapeOf = (sf) => {
    const a = composerOnSendAttr(sf);
    const e = a && ts.isJsxExpression(a) ? a.expression : a;
    return e && ts.isIdentifier(e);
  };
  check('D the original buggy wrapper is REJECTED by the B predicate', shapeOf(bug) === false);
  check('D the pass-through is ACCEPTED by the B predicate', shapeOf(good) === true);

  console.log('\n' + '='.repeat(72));
  console.log(`${PASS.length} passed, ${FAIL.length} failed   [node ${process.version}]`);
  FAIL.forEach((f) => console.log(`   x ${f}`));
  return FAIL.length ? 1 : 0;
}

process.exit(main());
