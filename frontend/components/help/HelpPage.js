'use client';
// Help & docs — the reading experience.
//
// Layout: a docs tree rail (SubnavShell's chrome, our own nav primitive inside) →
// the article column → an "On this page" rail. Plus a ⌘K palette over everything.
//
// CONTENT lives in ./docsContent.js (CATS + DOCS). This file owns only rendering.
// Every block type it can emit has a case in blockHtml() — a type with no case
// renders NOTHING, which is how the previous version silently dropped half its
// content. Keep the two in sync.
//
// THREE DESIGN RULES, from a study of Stripe / Anthropic / Linear / Vercel / Tailwind
// (the CSS block in views.css carries the full reasoning):
//   1. Content is the subject: prose 16px, chrome 13px.
//   2. Weight + colour carry hierarchy — never a filled box. The active nav state is
//      a rail segment, so hover rehearses selection and nothing shifts.
//   3. The accent is spent ONCE: the prose link underline, the `try` block, the focus
//      ring. Nothing else.
//
// We deliberately do NOT use atmos-ui's <SubItem> for the tree: it is generated CSS
// we would have to fight (its nowrap + fill-active + mandatory icon), and it cannot
// emit aria-current. SubnavShell stays — its head/actions/body chrome is correct.
//
// Article HTML is built as a string and injected with dangerouslySetInnerHTML
// (TRUSTED, static, in-repo docs — no user input reaches it) behind ONE delegated
// click handler.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@/lib/notify';
import { ATMOS_ICONS, SubnavShell, Button, IconButton, Icon } from '@/components/atmos-ui';
import { CATS, DOCS, ORDER, GROUP_OF } from './docsContent';

/* ── atmos icon → SVG string ────────────────────────────────────────────── */
function iconHtml(name, size) {
  const path = ATMOS_ICONS[name] || ATMOS_ICONS.dots;
  return (
    '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true">' + path + '</svg>'
  );
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function doc(id) { return DOCS[id] || null; }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); }

const KIND_LABEL = { tutorial: 'Tutorial', 'how-to': 'How-to', explanation: 'Explanation', reference: 'Reference' };

/* Search aliases, pinned per doc: the words a reader types that the page never says.
   Folded into the TITLE field so an alias hit ranks like a title hit, not a body hit. */
const ALIAS = {
  'permissions-and-seats': 'role roles admin access seat billing licence',
  'track-your-own-work': 'dnd notifications alerts mute',
  'talk-to-your-team': 'e2ee encrypted encryption secure dm slack discord',
  'tag-evidence': 'e2ee encrypted signal capture',
  'how-vernais-knows-things': 'kg graph ontology',
  'find-a-root-cause': 'rca why investigate prompt',
  'build-the-graph': 'kg brain reindex rebuild',
  'no-evidence': 'empty blank nothing missing',
  'workspaces-and-privacy': 'isolation tenant security',
  'supported-tools': 'integrations catalog connectors',
  'connect-a-tool': 'integration oauth credentials sync purge',
  'models-and-thinking': 'reasoning effort llm model',
  'limits-and-caps': 'quota cap maximum rate limit',
  'see-who-did-what': 'audit history log trail',
  'watch-what-you-shipped': 'launches outcome metric portfolio',
};

/* ── inline markup: **bold** · `code` · [[slug|Label]] ──────────────────── */
function inline(s) {
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, (_, c) => '<code class="dx-ic">' + c + '</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_, id, lbl) => '<a class="dx-xref" data-go="' + esc(id) + '">' + lbl + '</a>');
  return s;
}

function highlight(code) {
  const re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#[^\n]*|\/\/[^\n]*)|\b(curl|const|let|var|function|return|await|async|import|from|export|new|if|else|true|false|null|GET|POST|PUT|DELETE|Bearer)\b|\b(\d+(?:\.\d+)?)\b/g;
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    const cls = m[1] ? 'tok-s' : m[2] ? 'tok-c' : m[3] ? 'tok-k' : 'tok-n';
    out += '<span class="' + cls + '">' + esc(m[0]) + '</span>';
    last = re.lastIndex;
  }
  return out + esc(code.slice(last));
}

/* ── the block renderer ─────────────────────────────────────────────────── */
function blockHtml(b, ctx) {
  const t = b[0];

  if (t === 'h2') {
    return '<h2 id="' + slug(b[1]) + '">' + esc(b[1]) +
      '<span class="dx-anchor" data-anchor="' + slug(b[1]) + '" title="Copy link to this section">' + iconHtml('link', 13) + '</span></h2>';
  }
  if (t === 'h3') return '<h3>' + esc(b[1]) + '</h3>';
  if (t === 'p') return '<p>' + inline(b[1]) + '</p>';
  if (t === 'quote') return '<div class="doc__quote">' + inline(b[1]) + '</div>';
  if (t === 'rule') return '<hr class="dx-rule" />';

  if (t === 'list') {
    return '<ul class="dx-list">' + b[1].map((i) => '<li>' + inline(i) + '</li>').join('') + '</ul>';
  }

  if (t === 'cols') {
    return '<div class="doc__cols">' + b[1].map((c) =>
      '<div><div class="dx-cols__t">' + esc(c[0]) + '</div>' +
      '<p class="dx-cols__b">' + inline(c[1]) + '</p></div>'
    ).join('') + '</div>';
  }

  /* Callouts are typographic, not emoji — the label carries the kind.
       tip    — the rule (accent rail). The most common; the visual signature.
       note   — a caveat or a cost (neutral rail).
       accent — the counter-case to a recommendation.
       warn   — irreversible actions ONLY.                                     */
  if (t === 'callout') {
    const kinds = {
      tip: ['callout--dx callout--dx-tip', 'Tip'],
      note: ['callout--dx callout--dx-note', 'Note'],
      info: ['callout--dx callout--dx-note', 'Note'],
      accent: ['callout--dx callout--dx-acc', 'But'],
      warn: ['callout--dx callout--dx-warn', 'Careful'],
    };
    const k = kinds[b[1]] || kinds.note;
    return '<div class="' + k[0] + '"><span class="callout__k">' + k[1] + '</span>' +
      '<span class="callout__b">' + inline(b[2]) + '</span></div>';
  }

  if (t === 'steps') {
    return '<div class="dx-steps">' + b[1].map((s) =>
      '<div class="dx-step"><div class="dx-step__t">' + inline(s[0]) + '</div>' +
      '<div class="dx-step__d">' + inline(s[1]) + '</div></div>'
    ).join('') + '</div>';
  }

  if (t === 'params') {
    return '<div class="dx-table__wrap"><table class="dx-params"><thead><tr><th style="width:36%">Field</th><th>Description</th></tr></thead><tbody>' +
      b[1].map((p) =>
        '<tr><td><span class="dx-pname">' + esc(p[0]) + '</span>' +
        (p[2] ? '<span class="dx-req">required</span>' : '') +
        '<span class="dx-ptype">' + esc(p[1]) + '</span></td><td>' + inline(p[3]) + '</td></tr>'
      ).join('') + '</tbody></table></div>';
  }

  if (t === 'code') {
    return '<div class="dx-code"><div class="dx-code__bar"><span class="dx-code__lang">' + esc(b[1]) + '</span>' +
      '<button class="dx-code__copy" data-copy>' + iconHtml('copy', 12) + 'Copy</button></div>' +
      '<pre><code>' + highlight(b[2]) + '</code></pre></div>';
  }

  /* The jump list. CSS hides it whenever the TOC rail is present (they render the
     same h2s) — so it only ever appears on a narrow column. */
  if (t === 'contents') {
    const heads = (ctx && ctx.heads) || [];
    if (!heads.length) return '';
    return '<div class="dx-contents"><div class="dx-contents__h">Contents</div><ul>' +
      heads.map((h) => '<li><a data-anchor="' + h.id + '">' + esc(h.label) + '</a></li>').join('') +
      '</ul></div>';
  }

  /* ExamplePair: weaker vs stronger. Ink weight + colour carry the verdict — never hue. */
  if (t === 'pair') {
    const [, name, less, more, why] = b;
    return '<div class="dx-pair">' +
      (name ? '<div class="dx-pair__name">' + inline(name) + '</div>' : '') +
      '<div class="dx-pair__row">' +
        '<div class="dx-pair__col"><div class="dx-pair__lbl">Less effective</div>' +
          '<div class="dx-pair__q">' + esc(less) + '</div></div>' +
        '<div class="dx-pair__col dx-pair__col--more"><div class="dx-pair__lbl">More effective</div>' +
          '<div class="dx-pair__q">' + esc(more) + '</div></div>' +
      '</div>' +
      (why ? '<div class="dx-pair__why">' + inline(why) + '</div>' : '') +
    '</div>';
  }

  if (t === 'table') {
    const [, headers, rows] = b;
    return '<div class="dx-table__wrap"><table class="dx-table"><thead><tr>' +
      headers.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }

  if (t === 'anti') {
    return '<div class="dx-anti">' + b[1].map((a) =>
      '<div class="dx-anti__i">' +
        '<div class="dx-anti__name">' + inline(a[0]) + '</div>' +
        '<div class="dx-anti__m">' + inline(a[1]) + '</div>' +
        '<div class="dx-anti__fix"><b>Fix</b>' + inline(a[2]) + '</div>' +
      '</div>'
    ).join('') + '</div>';
  }

  if (t === 'thumb') {
    return '<div class="dx-thumb">' + b[1].map((r) =>
      '<div class="dx-thumb__r"><span class="dx-thumb__l">' + inline(r[0]) + '</span>' +
      '<span class="dx-thumb__eq">&#8776;</span>' +
      '<span class="dx-thumb__v">' + esc(r[1]) + '</span></div>'
    ).join('') + '</div>';
  }

  if (t === 'limit') {
    return '<div class="dx-limit">' + b[1].map((l) =>
      '<div class="dx-limit__i">' +
        '<div class="dx-limit__c"><div class="dx-limit__k">The limit</div><div class="dx-limit__v">' + inline(l[0]) + '</div></div>' +
        '<div class="dx-limit__c"><div class="dx-limit__k">What it means</div><div class="dx-limit__v">' + inline(l[1]) + '</div></div>' +
        '<div class="dx-limit__c dx-limit__c--do"><div class="dx-limit__k">Do this instead</div><div class="dx-limit__v">' + inline(l[2]) + '</div></div>' +
      '</div>'
    ).join('') + '</div>';
  }

  if (t === 'faq') {
    return '<div class="dx-faq">' + b[1].map((f) =>
      '<details><summary>' + esc(f[0]) + '</summary><div class="dx-faq__a">' + inline(f[1]) + '</div></details>'
    ).join('') + '</div>';
  }

  if (t === 'try') {
    return '<div class="dx-try"><span class="dx-try__k">Try</span>' +
      '<span class="dx-try__q">' + esc(b[1]) + '</span>' +
      '<button class="dx-try__c" data-try="' + esc(b[1]) + '" title="Ask this in chat">' + iconHtml('arrowR', 13) + '</button>' +
    '</div>';
  }

  if (t === 'related') {
    return '<div class="dx-related">' + b[1].map((r) => {
      const d = doc(r[0]);
      if (!d) return '';
      return '<div class="dx-relcard" data-go="' + esc(r[0]) + '">' +
        '<span class="dx-relcard__t">' + esc(r[1] || d.title) + '</span>' +
        iconHtml('arrowR', 13) + '</div>';
    }).join('') + '</div>';
  }

  return '';
}

function headsOf(d) {
  return d ? d.blocks.filter((b) => b[0] === 'h2').map((b) => ({ id: slug(b[1]), label: b[1] })) : [];
}

/* build the full article HTML for a doc */
function buildArticleHtml(sel) {
  const d = doc(sel);
  if (!d) return '';
  const ctx = { heads: headsOf(d) };
  const idx = ORDER.indexOf(sel);
  const prevId = idx > 0 ? ORDER[idx - 1] : null;
  const nextId = idx > -1 && idx < ORDER.length - 1 ? ORDER[idx + 1] : null;
  const prev = prevId ? doc(prevId) : null;
  const next = nextId ? doc(nextId) : null;

  return (
    '<div class="dx-bc"><span class="dx-bc__c" data-go="__home">Docs</span>' +
      '<span class="dx-bc__sep">' + iconHtml('chevRight', 11) + '</span>' +
      '<span class="dx-bc__c">' + esc(GROUP_OF[sel] || '') + '</span></div>' +
    '<h1>' + esc(d.title) + '</h1>' +
    '<p class="dx-lede">' + inline(d.lede) + '</p>' +
    '<div class="dx-meta">' +
      '<span class="dx-kind">' + esc(KIND_LABEL[d.kind] || d.kind) + '</span>' +
      '<span class="row">' + iconHtml('clock', 12) + esc(d.read) + ' read</span>' +
    '</div>' +
    d.blocks.map((b) => blockHtml(b, ctx)).join('') +
    '<div class="dx-helpful"><span>Was this page helpful?</span>' +
      '<button class="btn btn--sm" data-help="1">' + iconHtml('check', 13) + 'Yes</button>' +
      '<button class="btn btn--sm" data-help="0">No</button></div>' +
    '<div class="dx-pager">' +
      (prev ? '<div class="dx-pagecard" data-go="' + prevId + '"><span class="dx-pagecard__l">' + iconHtml('chevLeft', 11) + 'Previous</span><span class="dx-pagecard__t">' + esc(prev.title) + '</span></div>' : '<span></span>') +
      (next ? '<div class="dx-pagecard dx-pagecard--next" data-go="' + nextId + '"><span class="dx-pagecard__l">Next' + iconHtml('chevRight', 11) + '</span><span class="dx-pagecard__t">' + esc(next.title) + '</span></div>' : '<span></span>') +
    '</div>'
  );
}

/* markdown serialisation for "Copy page" — built from the BLOCKS, not innerText
   (which would copy button labels like "Copy" and "Yes/No"). */
function docToMarkdown(id) {
  const d = doc(id);
  if (!d) return '';
  const un = (s) => String(s).replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
  const out = ['# ' + d.title, '', '> ' + un(d.lede), ''];
  d.blocks.forEach((b) => {
    const t = b[0];
    if (t === 'h2') out.push('', '## ' + b[1], '');
    else if (t === 'h3') out.push('', '### ' + b[1], '');
    else if (t === 'p') out.push(un(b[1]), '');
    else if (t === 'quote') out.push('> ' + un(b[1]), '');
    else if (t === 'rule') out.push('---', '');
    else if (t === 'list') { b[1].forEach((i) => out.push('- ' + un(i))); out.push(''); }
    else if (t === 'cols') { b[1].forEach((c) => out.push('**' + c[0] + '** — ' + un(c[1]))); out.push(''); }
    else if (t === 'callout') out.push('> **' + (b[1] === 'accent' ? 'But' : b[1] === 'warn' ? 'Careful' : b[1][0].toUpperCase() + b[1].slice(1)) + '** — ' + un(b[2]), '');
    else if (t === 'steps') { b[1].forEach((s, i) => out.push((i + 1) + '. **' + un(s[0]) + '** — ' + un(s[1]))); out.push(''); }
    else if (t === 'code') out.push('```' + b[1], b[2], '```', '');
    else if (t === 'try') out.push('    ' + b[1], '');
    else if (t === 'pair') out.push('**' + un(b[1]) + '**', '- Less effective: `' + b[2] + '`', '- More effective: `' + b[3] + '`', b[4] ? '  ' + un(b[4]) : '', '');
    else if (t === 'table') { out.push('| ' + b[1].join(' | ') + ' |', '| ' + b[1].map(() => '---').join(' | ') + ' |'); b[2].forEach((r) => out.push('| ' + r.map(un).join(' | ') + ' |')); out.push(''); }
    else if (t === 'anti') { b[1].forEach((a) => out.push('**' + un(a[0]) + '** — ' + un(a[1]), '  Fix: ' + un(a[2]), '')); }
    else if (t === 'thumb') { b[1].forEach((r) => out.push('- ' + un(r[0]) + ' ≈ ' + r[1])); out.push(''); }
    else if (t === 'limit') { b[1].forEach((l) => out.push('- **' + un(l[0]) + '** — ' + un(l[1]) + ' Instead: ' + un(l[2]))); out.push(''); }
    else if (t === 'faq') { b[1].forEach((f) => out.push('**' + f[0] + '**', un(f[1]), '')); }
    else if (t === 'params') { b[1].forEach((p) => out.push('- `' + p[0] + '` (' + p[1] + ')' + (p[2] ? ' required' : '') + ' — ' + un(p[3]))); out.push(''); }
    else if (t === 'related') { out.push('## Related', ''); b[1].forEach((r) => out.push('- ' + (r[1] || r[0]))); out.push(''); }
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/* ── the docs home ──────────────────────────────────────────────────────── */
function HomeView({ onGo }) {
  return (
    <div className="dx fade-in">
      <div className="dx-hero">
        <h1>Help &amp; docs</h1>
        <p>
          Everything you need to ask Vernais a good question, trust the answer it gives back,
          and turn what you find into work that ships.
        </p>
      </div>
      {CATS.map((c) => (
        <div className="dx-homegrp" key={c.id}>
          <div className="dx-homegrp__h">
            <Icon name={c.icon} size={15} />
            <span className="dx-homegrp__t">{c.label}</span>
          </div>
          <p className="dx-homegrp__w">{c.why}</p>
          <div className="dx-cards">
            {c.items.map((id) => {
              const d = DOCS[id];
              if (!d) return null;
              return (
                <button className="dx-card" key={id} type="button" onClick={() => onGo(id)}>
                  <span className="dx-card__t">{d.title}</span>
                  <span className="dx-card__d">{d.lede}</span>
                  <span className="dx-card__k">{KIND_LABEL[d.kind] || d.kind}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── ⌘K palette ─────────────────────────────────────────────────────────── */
function CmdPalette({ index, onGo, onClose }) {
  const [q, setQ] = useState('');
  const [cur, setCur] = useState(0);
  const listRef = useRef(null);

  const hits = useMemo(() => {
    const query = q.trim().toLowerCase();
    const scored = index
      .map((e) => ({ e, score: !query ? 1 : e.title.includes(query) ? 3 : e.lede.includes(query) ? 2 : e.body.includes(query) ? 1 : 0 }))
      .filter((x) => x.score > 0);
    if (query) scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 40).map((x) => x.e);
  }, [q, index]);

  useEffect(() => { setCur(0); }, [q]);

  // keep the highlighted row in view as you arrow through
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector('[data-on="1"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [cur]);

  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCur((c) => (hits.length ? (c + 1) % hits.length : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((c) => (hits.length ? (c - 1 + hits.length) % hits.length : 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (hits[cur]) { onGo(hits[cur].id); onClose(); } }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  // Group by category, ordering the GROUPS by their best hit and the items within a
  // group by rank. Walking hits in rank order and cutting a new group on every change
  // repeats a header the moment ranks interleave ("Give it more…" twice, 1 apart).
  const groups = useMemo(() => {
    const by = new Map();
    hits.forEach((h, i) => {
      const g = GROUP_OF[h.id] || '';
      if (!by.has(g)) by.set(g, { g, best: i, items: [] });
      by.get(g).items.push({ h, i });
    });
    return [...by.values()].sort((a, b) => a.best - b.best);
  }, [hits]);

  return (
    <>
      <div className="dx-cmd-scrim" onClick={onClose} />
      <div className="dx-cmd" role="dialog" aria-modal="true" aria-label="Search docs">
        <div className="dx-cmd__in">
          <Icon name="search" size={16} />
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input
            autoFocus
            value={q}
            placeholder="Search the docs…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            aria-label="Search docs"
          />
          <span className="dx-cmd__esc">esc</span>
        </div>
        <div className="dx-cmd__list" ref={listRef}>
          {hits.length ? groups.map((grp) => (
            <div key={grp.g}>
              <div className="dx-cmd__cat">{grp.g}</div>
              {grp.items.map(({ h, i }) => (
                <div
                  key={h.id}
                  className="dx-cmd__i"
                  data-on={i === cur ? '1' : '0'}
                  onMouseEnter={() => setCur(i)}
                  onClick={() => { onGo(h.id); onClose(); }}
                >
                  <span className="dx-cmd__t">{h.d.title}</span>
                  <span className="dx-cmd__d">{h.d.lede}</span>
                </div>
              ))}
            </div>
          )) : (
            <div className="dx-cmd__empty">No pages match “{q}”.</div>
          )}
        </div>
      </div>
    </>
  );
}

/* ── view ───────────────────────────────────────────────────────────────── */
export default function HelpPage({ onNavigate, openId = null, onConsumeOpen, onOpenChange }) {
  const [sel, setSel] = useState('__home');
  // URL deep-link: open a doc topic from /help/:topic (one-shot); report the open topic UP.
  useEffect(() => { if (openId) { if (DOCS[openId]) setSel(openId); onConsumeOpen?.(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [openId]);
  useEffect(() => { onOpenChange?.(sel && sel !== '__home' ? sel : null); }, [sel, onOpenChange]);
  const [tocCur, setTocCur] = useState(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [query, setQuery] = useState('');   // inline live search over the left nav
  const articleRef = useRef(null);
  const scrollRef = useRef(null);
  const navRef = useRef(null);

  const isHome = sel === '__home';
  const d = isHome ? null : doc(sel);

  const heads = useMemo(() => headsOf(d), [d]);
  const articleHtml = useMemo(() => (isHome ? '' : buildArticleHtml(sel)), [sel, isHome]);

  /* Full-text index, built once. Title and lede carry the most meaning, but the word
     a reader wants is often only in the BODY ("encrypted", "promo code") — a docs
     search that cannot find those sends them to Google. Ranked title > lede > body. */
  const INDEX = useMemo(() => {
    const flat = (n, out) => {
      if (typeof n === 'string') out.push(n);
      else if (Array.isArray(n)) n.forEach((x) => flat(x, out));
      return out;
    };
    return ORDER.filter((id) => DOCS[id]).map((id) => {
      const dd = DOCS[id];
      return {
        id,
        d: dd,
        title: (dd.title + ' ' + (ALIAS[id] || '')).toLowerCase(),
        lede: dd.lede.toLowerCase(),
        body: flat(dd.blocks, []).join(' ').toLowerCase(),
      };
    });
  }, []);

  /* Inline live search: reuse the INDEX match logic (title/lede/body includes the
     lowercased query) to build the set of doc ids the left nav should show. null =
     empty query → no filter, show everything. */
  const matchIds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const s = new Set();
    INDEX.forEach((e) => { if (e.title.includes(q) || e.lede.includes(q) || e.body.includes(q)) s.add(e.id); });
    return s;
  }, [query, INDEX]);

  const go = useCallback((id) => {
    if (id !== '__home' && !DOCS[id]) { toast('That page is coming soon'); return; }
    setSel(id);
    setNoteOpen(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);

  useEffect(() => { setTocCur(heads.length ? heads[0].id : null); }, [sel, heads]);

  // Deep-linking into a group near the bottom leaves the tall rail scrolled to the
  // top, so the active item is off-screen. Pull it into view on change.
  useEffect(() => {
    const el = navRef.current && navRef.current.querySelector('[aria-current="page"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  // scroll-spy
  useEffect(() => {
    const container = scrollRef.current;
    const art = articleRef.current;
    if (!container || !art || !heads.length) return undefined;
    let raf = 0;
    function spy() {
      raf = 0;
      const mt = container.getBoundingClientRect().top;
      let cur = heads[0].id;
      heads.forEach((h) => {
        const elx = art.querySelector('#' + CSS.escape(h.id));
        if (elx && elx.getBoundingClientRect().top - mt <= 110) cur = h.id;
      });
      setTocCur(cur);
    }
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(spy); };
    container.addEventListener('scroll', onScroll);
    spy();
    return () => { container.removeEventListener('scroll', onScroll); if (raf) window.cancelAnimationFrame(raf); };
  }, [heads]);

  /* Keys, matching DocSearch's real defaults — the asymmetry is deliberate:
     ⌘K/Ctrl+K TOGGLES · "/" only OPENS · Esc always closes. */
  useEffect(() => {
    function onKey(e) {
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmdOpen((o) => !o); return; }
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setCmdOpen(true); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // lock body scroll while the palette is open
  useEffect(() => {
    if (!cmdOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [cmdOpen]);

  const askInChat = useCallback((prompt) => {
    try { window.sessionStorage.setItem('atmos_chat_seed', prompt); } catch (err) { /* noop */ }
    if (onNavigate) onNavigate('chat');
    else toast('Open the Chat section to ask this');
  }, [onNavigate]);

  // one delegated handler for the whole article
  const onArticleClick = useCallback((e) => {
    const goEl = e.target.closest('[data-go]');
    if (goEl && articleRef.current && articleRef.current.contains(goEl)) { go(goEl.getAttribute('data-go')); return; }

    const tryEl = e.target.closest('[data-try]');
    if (tryEl) { askInChat(tryEl.getAttribute('data-try')); return; }

    const copyEl = e.target.closest('[data-copy]');
    if (copyEl) {
      const wrap = copyEl.closest('.dx-code');
      const codeEl = wrap && wrap.querySelector('code');
      if (codeEl) { try { navigator.clipboard.writeText(codeEl.innerText); } catch (err) { /* noop */ } }
      copyEl.innerHTML = iconHtml('check', 12) + 'Copied';
      setTimeout(() => { copyEl.innerHTML = iconHtml('copy', 12) + 'Copy'; }, 1400);
      return;
    }

    const anchorEl = e.target.closest('[data-anchor]');
    if (anchorEl && articleRef.current) {
      const target = articleRef.current.querySelector('#' + CSS.escape(anchorEl.getAttribute('data-anchor')));
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const helpEl = e.target.closest('[data-help]');
    if (helpEl) {
      if (helpEl.getAttribute('data-help') === '1') {
        toast('Thanks — glad it helped.', { type: 'success' });
        setNoteOpen(false);
      } else {
        setNoteOpen(true);
      }
    }
  }, [go, askInChat]);

  const scrollToHead = useCallback((id) => {
    const target = articleRef.current && articleRef.current.querySelector('#' + CSS.escape(id));
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const copyPage = useCallback(() => {
    try { navigator.clipboard.writeText(docToMarkdown(sel)); toast('Page copied as markdown', { type: 'success' }); }
    catch (err) { toast('Could not copy'); }
  }, [sel]);

  const askAboutPage = useCallback(() => {
    askInChat(d ? `I'm reading the "${d.title}" help page. ` : '');
  }, [d, askInChat]);

  return (
    <div className="split dx-root" style={{ flex: 1, minHeight: 0 }}>
      <SubnavShell
        sub="DOCUMENTATION"
        title="Help & docs"
        className="dx-subnav"
        actions={null}
      >
        {/* Inline live search — a native text input (blinking caret for free) pinned
            above the tree. Typing filters the nav in place; the ⌘K/'/' palette stays
            as a secondary global entry point. */}
        <div style={{ margin: '0 0 6px' }}>
          <input
            className="dx-srch-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search docs…"
            aria-label="Search docs"
          />
        </div>

        <div ref={navRef}>
          <div
            className="dx-nav-top"
            role="link"
            tabIndex={0}
            aria-current={isHome ? 'page' : undefined}
            onClick={() => go('__home')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('__home'); } }}
          >
            <Icon name="home" size={14} />
            Overview
          </div>

          {CATS.map((c) => {
            const items = c.items.filter((id) => DOCS[id] && (!matchIds || matchIds.has(id)));
            if (!items.length) return null;   // hide a category whose items all filtered out
            return (
              <React.Fragment key={c.id}>
                <div className="dx-nav-cat">
                  <Icon name={c.icon} size={12} />
                  {c.label}
                </div>
                <div className="dx-nav-grp">
                  {items.map((id) => (
                    <div
                      key={id}
                      className="dx-nav-item"
                      role="link"
                      tabIndex={0}
                      aria-current={sel === id ? 'page' : undefined}
                      onClick={() => go(id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(id); } }}
                    >
                      {DOCS[id].title}
                    </div>
                  ))}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </SubnavShell>

      <div className="view" ref={scrollRef} style={{ overflowY: 'auto' }}>
        <div className="view__pad view__pad--wide" style={{ paddingTop: 28 }}>
          <div className="dx-grid">
            {isHome ? (
              <HomeView onGo={go} />
            ) : (
              <article
                className="dx fade-in"
                ref={articleRef}
                onClick={onArticleClick}
                dangerouslySetInnerHTML={{ __html: articleHtml }}
              />
            )}

            <aside className="dx-rail">
              {!isHome && heads.length ? (
                <>
                  <div className="dx-toc__h">On this page</div>
                  <div className="dx-toc">
                    {heads.map((h) => (
                      // eslint-disable-next-line jsx-a11y/anchor-is-valid
                      <a
                        key={h.id}
                        className={h.id === tocCur ? 'dx-toc--on' : undefined}
                        aria-current={h.id === tocCur ? 'location' : undefined}
                        onClick={() => scrollToHead(h.id)}
                      >{h.label}</a>
                    ))}
                  </div>
                </>
              ) : null}

              {!isHome ? (
                <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
                  <Button size="sm" icon="copy" onClick={copyPage} style={{ flex: 1, justifyContent: 'center' }}>Copy</Button>
                  <Button size="sm" icon="ai" onClick={askAboutPage} style={{ flex: 1, justifyContent: 'center' }}>Ask</Button>
                </div>
              ) : null}

              <div className="drail__card">
                <div className="strong" style={{ marginBottom: 4 }}>Still stuck?</div>
                <p className="faint" style={{ fontSize: 'var(--dx-t-ui)', marginBottom: 12, lineHeight: 1.5 }}>
                  Ask Vernais about this page — it can read your workspace and answer with your own data.
                </p>
                <Button variant="accent" pill icon="ai" onClick={askAboutPage} style={{ width: '100%', justifyContent: 'center' }}>
                  Ask Vernais
                </Button>
              </div>
            </aside>
          </div>

          {noteOpen && !isHome ? (
            <div className="dx-hf">
              <div className="dx-hf__row">
                <input
                  autoFocus
                  placeholder="What was missing or wrong on this page? (optional)"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { setNoteOpen(false); toast('Thanks — we’ll fix this page.', { type: 'success' }); }
                  }}
                />
                <IconButton
                  icon="arrowR"
                  aria-label="Send feedback"
                  title="Send"
                  onClick={() => { setNoteOpen(false); toast('Thanks — we’ll fix this page.', { type: 'success' }); }}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {cmdOpen ? <CmdPalette index={INDEX} onGo={go} onClose={() => setCmdOpen(false)} /> : null}
    </div>
  );
}
