/*
  dbFormula — a SAFE Notion-style formula engine for database properties. No eval / no `new Function`
  (formulas live on shared/public pages, so untrusted-content-safe). A tiny tokenizer + recursive-descent
  parser → AST → evaluate against a row's property values. Prop refs: {Property Name} or prop("Name").
  Supports: numbers, "strings", true/false, + - * / %, unary -, comparisons == != < > <= >=, && || !,
  parentheses, and functions: if, and, or, not, empty, concat, join, length, round, floor, ceil, abs,
  sqrt, pow, min, max, sum, average, mod, lower, upper, trim, contains, startsWith, endsWith, replace,
  slice, toNumber, format, ifs. Errors return '' (never throw into the UI).
*/

const FUNCS = {
  if: (c, a, b) => (truthy(c) ? a : b),
  ifs: (...args) => { for (let i = 0; i + 1 < args.length; i += 2) { if (truthy(args[i])) return args[i + 1]; } return args.length % 2 ? args[args.length - 1] : ''; },
  and: (...a) => a.every(truthy),
  or: (...a) => a.some(truthy),
  not: (a) => !truthy(a),
  empty: (a) => a == null || a === '' || (Array.isArray(a) && a.length === 0),
  concat: (...a) => a.map(toStr).join(''),
  join: (sep, ...a) => a.map(toStr).join(toStr(sep)),
  length: (a) => (a == null ? 0 : (Array.isArray(a) ? a.length : toStr(a).length)),
  round: (a, n) => roundN(num(a), n == null ? 0 : num(n)),
  floor: (a) => Math.floor(num(a)),
  ceil: (a) => Math.ceil(num(a)),
  abs: (a) => Math.abs(num(a)),
  sqrt: (a) => Math.sqrt(num(a)),
  pow: (a, b) => Math.pow(num(a), num(b)),
  mod: (a, b) => num(a) % num(b),
  min: (...a) => Math.min(...a.map(num)),
  max: (...a) => Math.max(...a.map(num)),
  sum: (...a) => a.reduce((s, x) => s + num(x), 0),
  average: (...a) => (a.length ? a.reduce((s, x) => s + num(x), 0) / a.length : 0),
  lower: (a) => toStr(a).toLowerCase(),
  upper: (a) => toStr(a).toUpperCase(),
  trim: (a) => toStr(a).trim(),
  contains: (a, b) => toStr(a).includes(toStr(b)),
  startsWith: (a, b) => toStr(a).startsWith(toStr(b)),
  endsWith: (a, b) => toStr(a).endsWith(toStr(b)),
  replace: (a, b, c) => toStr(a).split(toStr(b)).join(toStr(c)),
  slice: (a, s, e) => toStr(a).slice(num(s), e == null ? undefined : num(e)),
  toNumber: (a) => num(a),
  format: (a) => toStr(a),
};

function truthy(v) { return !(v == null || v === '' || v === false || v === 0 || (Array.isArray(v) && v.length === 0)); }
function num(v) { if (typeof v === 'number') return v; if (v === true) return 1; if (v === false || v == null) return 0; const n = parseFloat(String(v)); return Number.isFinite(n) ? n : 0; }
function toStr(v) { if (v == null) return ''; if (Array.isArray(v)) return v.map(toStr).join(', '); if (v === true) return 'true'; if (v === false) return 'false'; return String(v); }
function roundN(n, d) { const f = 10 ** d; return Math.round(n * f) / f; }

// ── tokenizer ──
function tokenize(src) {
  const toks = []; let i = 0; const s = src;
  const push = (type, value) => toks.push({ type, value });
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i += 1; continue; }
    if (c === '{') { let j = s.indexOf('}', i); if (j < 0) j = s.length; push('prop', s.slice(i + 1, j).trim()); i = j + 1; continue; }
    if (c === '"' || c === "'") { let j = i + 1; let str = ''; while (j < s.length && s[j] !== c) { if (s[j] === '\\') { str += s[j + 1]; j += 2; } else { str += s[j]; j += 1; } } push('str', str); i = j + 1; continue; }
    if (/[0-9.]/.test(c)) { let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j += 1; push('num', parseFloat(s.slice(i, j))); i = j; continue; }
    if (/[a-zA-Z_]/.test(c)) { let j = i; while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j += 1; const w = s.slice(i, j); if (w === 'true') push('bool', true); else if (w === 'false') push('bool', false); else if (w === 'null') push('null', null); else push('ident', w); i = j; continue; }
    const two = s.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { push('op', two); i += 2; continue; }
    if ('+-*/%()<>!,'.includes(c)) { push(c === '(' || c === ')' || c === ',' ? c : 'op', c); i += 1; continue; }
    i += 1; // skip unknown
  }
  return toks;
}

// ── parser (recursive descent) ──
function parse(toks) {
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (t) => { const tk = next(); if (!tk || tk.type !== t) throw new Error('parse'); return tk; };

  function parseExpr() { return parseOr(); }
  function parseOr() { let l = parseAnd(); while (peek() && peek().type === 'op' && peek().value === '||') { next(); l = { t: 'bin', op: '||', l, r: parseAnd() }; } return l; }
  function parseAnd() { let l = parseCmp(); while (peek() && peek().type === 'op' && peek().value === '&&') { next(); l = { t: 'bin', op: '&&', l, r: parseCmp() }; } return l; }
  function parseCmp() { let l = parseAdd(); while (peek() && peek().type === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(peek().value)) { const op = next().value; l = { t: 'bin', op, l, r: parseAdd() }; } return l; }
  function parseAdd() { let l = parseMul(); while (peek() && peek().type === 'op' && ['+', '-'].includes(peek().value)) { const op = next().value; l = { t: 'bin', op, l, r: parseMul() }; } return l; }
  function parseMul() { let l = parseUnary(); while (peek() && peek().type === 'op' && ['*', '/', '%'].includes(peek().value)) { const op = next().value; l = { t: 'bin', op, l, r: parseUnary() }; } return l; }
  function parseUnary() { if (peek() && peek().type === 'op' && (peek().value === '-' || peek().value === '!')) { const op = next().value; return { t: 'un', op, x: parseUnary() }; } return parsePrimary(); }
  function parsePrimary() {
    const tk = next(); if (!tk) throw new Error('eof');
    if (tk.type === 'num') return { t: 'lit', v: tk.value };
    if (tk.type === 'str') return { t: 'lit', v: tk.value };
    if (tk.type === 'bool') return { t: 'lit', v: tk.value };
    if (tk.type === 'null') return { t: 'lit', v: null };
    if (tk.type === 'prop') return { t: 'prop', name: tk.value };
    if (tk.type === '(') { const e = parseExpr(); expect(')'); return e; }
    if (tk.type === 'ident') {
      if (peek() && peek().type === '(') { next(); const args = []; if (!(peek() && peek().type === ')')) { args.push(parseExpr()); while (peek() && peek().type === ',') { next(); args.push(parseExpr()); } } expect(')'); return { t: 'call', name: tk.value, args }; }
      return { t: 'propname', name: tk.value };   // bare ident = prop by name (Notion allows unquoted)
    }
    throw new Error('unexpected');
  }
  const ast = parseExpr();
  return ast;
}

function evalNode(node, vars) {
  switch (node.t) {
    case 'lit': return node.v;
    case 'prop': case 'propname': return vars[node.name];
    case 'un': { const x = evalNode(node.x, vars); return node.op === '-' ? -num(x) : !truthy(x); }
    case 'bin': {
      const op = node.op;
      if (op === '&&') return truthy(evalNode(node.l, vars)) && truthy(evalNode(node.r, vars));
      if (op === '||') return truthy(evalNode(node.l, vars)) || truthy(evalNode(node.r, vars));
      const l = evalNode(node.l, vars); const r = evalNode(node.r, vars);
      switch (op) {
        case '+': return (typeof l === 'string' || typeof r === 'string') ? toStr(l) + toStr(r) : num(l) + num(r);
        case '-': return num(l) - num(r);
        case '*': return num(l) * num(r);
        case '/': return num(r) === 0 ? 0 : num(l) / num(r);
        case '%': return num(l) % num(r);
        case '==': return looseEq(l, r);
        case '!=': return !looseEq(l, r);
        case '<': return num(l) < num(r);
        case '>': return num(l) > num(r);
        case '<=': return num(l) <= num(r);
        case '>=': return num(l) >= num(r);
        default: return '';
      }
    }
    case 'call': {
      const fn = FUNCS[node.name]; if (!fn) return '';
      return fn(...node.args.map((a) => evalNode(a, vars)));
    }
    default: return '';
  }
}
function looseEq(a, b) { if (typeof a === 'number' || typeof b === 'number') return num(a) === num(b); return toStr(a) === toStr(b); }

// cache parsed ASTs by formula string
const _cache = new Map();
export function evalFormula(formula, vars) {
  if (!formula || !String(formula).trim()) return '';
  try {
    let ast = _cache.get(formula);
    if (!ast) { ast = parse(tokenize(String(formula))); _cache.set(formula, ast); }
    const out = evalNode(ast, vars || {});
    if (out == null) return '';
    if (typeof out === 'number') return Number.isInteger(out) ? out : roundN(out, 6);
    return out;
  } catch { return ''; }
}

// the FUNC names (for the formula editor's helper list)
export const FORMULA_FUNCS = Object.keys(FUNCS);
