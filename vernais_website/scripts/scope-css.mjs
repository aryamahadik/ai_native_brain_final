#!/usr/bin/env node
/* Scope a CSS file under a single root class so multiple page stylesheets can
   coexist in one bundled SPA without colliding. Rules:
   - `:root`, `html`, `body`  -> the scope class itself (vars + page bg land on the wrapper)
   - every other selector      -> prefixed with `.scope `
   - @media / @supports        -> recurse into the block
   - @keyframes / @font-face   -> passed through untouched (keyframe names are unique)
   Usage: node scope-css.mjs <input.css> <scopeClass> <output.css>
*/
import { readFileSync, writeFileSync } from 'node:fs';

const [, , inFile, scope, outFile] = process.argv;
if (!inFile || !scope || !outFile) {
  console.error('usage: scope-css.mjs <in> <scopeClass> <out>');
  process.exit(1);
}

// Split a CSS string into top-level rules, respecting comments and nesting.
function splitRules(css) {
  const rules = [];
  let i = 0;
  const n = css.length;
  let buf = '';
  while (i < n) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '{') {
      const prelude = buf.trim();
      buf = '';
      let depth = 1;
      let j = i + 1;
      while (j < n && depth > 0) {
        const c = css[j];
        if (c === '/' && css[j + 1] === '*') {
          const e = css.indexOf('*/', j + 2);
          j = e === -1 ? n : e + 2;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) break;
        }
        j++;
      }
      rules.push({ prelude, body: css.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (ch === ';' && buf.trim().startsWith('@')) {
      rules.push({ atStatement: buf.trim() + ';' });
      buf = '';
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  return rules;
}

// Split a selector list on top-level commas (ignoring commas inside parens).
function splitSelectors(sel) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of sel) {
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function scopeSelector(sel, scope) {
  return splitSelectors(sel)
    .map((s) => {
      s = s.trim();
      if (!s) return s;
      if (s === ':root' || s === 'html' || s === 'body') return `.${scope}`;
      return `.${scope} ${s}`;
    })
    .join(', ');
}

function scopeBlock(css, scope) {
  let out = '';
  for (const r of splitRules(css)) {
    if (r.atStatement) {
      out += r.atStatement + '\n';
      continue;
    }
    const p = r.prelude;
    if (/^@(-\w+-)?keyframes\b/.test(p) || /^@font-face\b/.test(p) || /^@page\b/.test(p)) {
      out += `${p} {${r.body}}\n`;
    } else if (/^@(media|supports|container|layer)\b/.test(p)) {
      out += `${p} {\n${scopeBlock(r.body, scope)}}\n`;
    } else if (p.startsWith('@')) {
      out += `${p} {${r.body}}\n`;
    } else {
      out += `${scopeSelector(p, scope)} {${r.body}}\n`;
    }
  }
  return out;
}

const src = readFileSync(inFile, 'utf8');
writeFileSync(outFile, scopeBlock(src, scope));
console.log(`scoped ${inFile} -> ${outFile} (.${scope})`);
