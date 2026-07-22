'use client';

import { useRef, useEffect, useState, useMemo, useCallback, Fragment } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_MODELS, EFFORT_LEVELS, FALLBACK_THINKING } from '@/lib/chatModels';
import ChatMarkdown from './ChatMarkdown';
import ContextMeter from './ContextMeter';
import { fmtTokens } from '@/lib/chatMeta';
import { safeHref } from '@/lib/safeHref';
import { extractFile, fileKind, shortFileName } from '@/lib/chatFiles';
import { RjrTimeline, RjrDetails } from '@/components/Investigation';
import { VizPanel, InvestigationViz } from '@/components/InvestigationViz';
// atmos-ui — re-skin presentation onto the shared design system (Path A: data/logic UNCHANGED,
// only markup + which components render). The whole view is scoped under `.atmos-ui` (see the root
// <div> in ChatWorkspace), and discrete presentational surfaces (avatar, file badges, icon buttons,
// primary CTA, empty-state, eyebrows, mono instruments) compose from atmos-ui.
import { IconButton, Icon, BrandLogo } from '@/components/atmos-ui';
import { getCatalog } from '@/lib/integrationsApi';
import { getGraphMeta } from '@/lib/graphApi';
import { listInitiatives } from '@/lib/initiativesApi';

function fmtThought(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

// compact clock for the LIVE header ("0:07" → "1:23" → "1:02:09") — whole seconds, no sub-second jitter.
function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}
// settled duration ("12.4s" / "2m 04s") — the receipt in the collapsed header.
function fmtDur(ms) {
  const s = (ms || 0) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return `${m}m ${String(r).padStart(2, '0')}s`;
}
// LIVE elapsed clock — ticks once a second (proof-of-life; a spinner alone reads as a hang). The interval
// only runs while `live`, and is cleared on settle, so an idle/settled turn never repaints.
function useElapsed(startedAt, live) {
  // Init `now` to startedAt (deterministic) so the FIRST render is always "0:00" on both SSR and client —
  // reading Date.now() during render would mismatch on hydration. The real clock starts in the effect.
  const [now, setNow] = useState(startedAt || 0);
  useEffect(() => {
    if (!live || !startedAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live, startedAt]);
  if (!startedAt) return '';
  return fmtClock(Math.max(0, (now - startedAt) / 1000));
}

// Isolated live clock: it owns its OWN 1s interval, so the ticking timer re-renders ONLY this tiny text
// node — NOT the parent <Trace> (a 40-step list). Ticking the whole Trace every second was re-running
// groupCode and remounting every step/group each tick → the flicker. Keep the interval here, alone.
function LiveClock({ startedAt }) {
  const [now, setNow] = useState(startedAt || 0);
  useEffect(() => {
    if (!startedAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  if (!startedAt) return 'LIVE';
  return fmtClock(Math.max(0, (now - startedAt) / 1000));
}

// present-tense verb for the LIVE header, from the running tool row ("Read server.py" → "Reading server.py…").
// Returns null when the row has no clean action verb, so the header falls back to the lane constant.
const _LIVE_VERB = { Read: 'Reading', Grep: 'Grepping', Search: 'Searching', Searched: 'Searching',
  Trace: 'Tracing', List: 'Listing', Run: 'Running', Clone: 'Cloning', Find: 'Finding', Open: 'Opening',
  Reading: 'Reading', Cloning: 'Cloning', Fetch: 'Fetching', Query: 'Querying', Count: 'Counting',
  Sample: 'Sampling', Explore: 'Exploring' };
function livePhaseLabel(step) {
  if (!step) return null;
  const { title } = deriveTitleChip(step);
  const words = String(title || '').trim().split(/\s+/);
  const present = _LIVE_VERB[words[0]];
  if (!present) return null;
  const rest = words.slice(1).join(' ').replace(/[“"']/g, '').trim();
  return rest ? `${present} ${rest}…` : `${present}…`;
}

// settled-header RECEIPT by lane: past-tense label + a real count (steps, or web sources). Returns null for
// a pure-reasoning turn so the Trace falls back to "Thought for Ns".
function laneReceipt({ isCodeTurn, isDeepTurn, isWebTurn, isScrape, hasSteps, n, srcN }) {
  const steps = `${n} step${n === 1 ? '' : 's'}`;
  if (isCodeTurn) return `Explored the codebase · ${steps}`;
  if (isWebTurn) return srcN > 0 ? `Searched the web · ${srcN} source${srcN === 1 ? '' : 's'}` : `Searched the web · ${steps}`;
  if (isDeepTurn) return `Researched · ${steps}`;
  if (isScrape) return `Scraped the web · ${steps}`;
  if (hasSteps) return `Looked it up · ${steps}`;
  return null;
}

// render **bold** inline (the lookup step details emphasize the operation, e.g. "operation **latest**")
function inlineBold(text) {
  return String(text || '').split(/(\*\*[^*]+\*\*)/g).map((seg, i) => {
    const m = seg.match(/^\*\*([^*]+)\*\*$/);
    return m ? <b key={i}>{m[1]}</b> : <span key={i}>{seg}</span>;
  });
}

const favicon = (dom) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(dom || '')}&sz=64`;

// A website logo (favicon) with a graceful globe fallback if the favicon 404s.
function Favicon({ src, domain }) {
  const [bad, setBad] = useState(false);
  const url = src || (domain && domain.trim() ? favicon(domain) : null);
  if (!url || bad) {
    return (
      <span className="ro-fav ro-fav--fallback" aria-hidden="true">
        <Icon name="globe" size={12} />
      </span>
    );
  }
  return <img className="ro-fav" src={url} alt="" loading="lazy" onError={() => setBad(true)} />;
}

// ── Message action toolbar (copy · like · dislike · regenerate · sources) ─────
const ACT_ICON_NAME = { copy: 'copy', check: 'check', up: 'arrowUp', down: 'arrowDn', regen: 'refresh', edit: 'edit', initiative: 'star' };
function ActIcon({ k }) {
  return <Icon name={ACT_ICON_NAME[k] || 'dots'} size={14} />;
}

// Aggregate the web sources a turn surfaced (dedup by url), for the "N sources" pill.
function turnSources(m) {
  const steps = m?.lookupSteps || [];
  const seen = new Map();
  for (const s of steps) {
    (s.sources || []).forEach((src) => {
      const key = src.url || src.domain;
      if (key && !seen.has(key)) seen.set(key, { url: src.url, domain: src.domain, favicon: src.favicon, title: src.title, snippet: src.snippet });
    });
    if (s.kind === 'web_read' && (s.url || s.domain)) {
      const key = s.url || s.domain;
      if (key && !seen.has(key)) seen.set(key, { url: s.url, domain: s.domain, favicon: s.favicon, title: s.detail || s.domain, read: true });
    }
  }
  return [...seen.values()];
}

// The "N sources" pill — a favicon stack + count. Click TOGGLES the right-side Sources panel (ChatGPT/
// Claude style): opens it, or closes it if it's already showing this turn's sources (active). The full
// list lives in <SourcesPanel>, not a cramped inline popover.
function SourcesPill({ sources, onToggle, active }) {
  if (!sources || !sources.length) return null;
  const favs = []; const seen = new Set();
  for (const s of sources) { const d = s.domain || s.url; if (d && !seen.has(d)) { seen.add(d); favs.push(s); } if (favs.length >= 3) break; }
  return (
    <button type="button" className={`btn btn--ghost btn--sm chip${active ? ' chip--active' : ''}`} aria-pressed={active}
      onClick={() => onToggle && onToggle()} title={active ? 'Hide sources' : 'View sources'}>
      <span className="row gap1" style={{ display: 'inline-flex' }}>{favs.map((s, i) => <Favicon key={i} src={s.favicon} domain={s.domain} />)}</span>
      <span>{sources.length} sources</span>
    </button>
  );
}

// The right-side SOURCES PANEL (ChatGPT/Claude style): SLIDES in/out smoothly from the right, full
// height, lists every web source the turn used — favicon · publisher · title · snippet — each a
// clickable card that opens the page in a new tab. Closed ONLY via the ✕ button or Escape (NOT by
// clicking outside — there is no scrim, so the chat behind stays readable/interactive).
function SourcesPanel({ sources, onClose }) {
  const ref = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;                 // always the latest, without re-running the mount effect
  const closingRef = useRef(false);
  const [topOffset, setTopOffset] = useState(60);   // sit BELOW the top command bar, not over it
  // close = slide OUT (Web Animations API), THEN unmount — symmetrical with the slide-in. Guarded so a
  // double trigger (Escape + ✕) can't fire twice; a setTimeout backstops the onfinish in case it's missed.
  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const el = ref.current;
    let fired = false;
    const done = () => { if (fired) return; fired = true; onCloseRef.current && onCloseRef.current(); };  // fire ONCE
    if (el && el.animate) {
      const a = el.animate(
        [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(100%)', opacity: 0.2 }],
        { duration: 230, easing: 'cubic-bezier(.4,0,.7,1)', fill: 'forwards' });
      a.onfinish = done;
      setTimeout(done, 280);   // backstop if onfinish is missed (no-op once `fired`)
    } else { done(); }
  }, []);
  // a content switch (clicking a DIFFERENT turn's pill while open) re-arms the close guard
  useEffect(() => { closingRef.current = false; }, [sources]);
  useEffect(() => {
    const tb = document.querySelector('.topbar');
    if (tb) setTopOffset(Math.max(0, Math.round(tb.getBoundingClientRect().bottom)));
    if (ref.current && ref.current.animate) {
      ref.current.animate(
        [{ transform: 'translateX(100%)', opacity: 0.3 }, { transform: 'translateX(0)', opacity: 1 }],
        { duration: 280, easing: 'cubic-bezier(.32,.72,0,1)' });
    }
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);   // added ONCE (empty deps) — no per-render churn
    return () => document.removeEventListener('keydown', onKey);
  }, [close]);
  if (!sources) return null;
  const pretty = (d) => (d || '').replace(/^www\./, '');
  if (typeof document === 'undefined') return null;   // SSR guard (portal needs a real body)
  // PORTAL to <body>: a parent with `transform`/`filter`/`will-change` makes `position:fixed` resolve
  // against THAT ancestor (not the viewport), which pushed the panel's header — and its ✕ — off-screen.
  // Rendering into <body> makes the panel truly viewport-fixed, so the header + ✕ are always visible.
  return createPortal(
    <aside ref={ref} className="split__rail split__rail--wide" role="dialog" aria-label="Sources"
      style={{ position: 'fixed', top: topOffset, right: 0, bottom: 0, zIndex: 80, background: 'var(--ground)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* header is pinned (flex:none) so the Sources title + close ✕ stay fixed while the list scrolls below */}
      <div className="rail-top" style={{ flex: 'none' }}>
        <span className="row gap2">
          <span className="eyebrow">Sources</span>
          <span className="chip chip--mono">{sources.length}</span>
        </span>
        <IconButton size="sm" variant="ghost" onClick={close} aria-label="Close sources" title="Close">
          <Icon name="x" size={15} />
        </IconButton>
      </div>
      <div className="col gap2" style={{ padding: '10px 14px 24px', overflowY: 'auto', flex: 1, minHeight: 0 }}>
        {sources.map((s, i) => (
          <a key={`${s.url || s.domain}-${i}`} href={safeHref(s.url)} target="_blank" rel="noopener noreferrer" className="tres"
            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <div className="row gap2" style={{ alignItems: 'center' }}>
              <Favicon src={s.favicon} domain={s.domain} />
              <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{pretty(s.domain) || 'source'}</span>
              {s.read ? <span className="chip chip--mono">read</span> : null}
            </div>
            <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{s.title || pretty(s.domain)}</div>
            {s.snippet ? <div className="muted" style={{ fontSize: 'var(--t-xs)' }}>{s.snippet}</div> : null}
          </a>
        ))}
      </div>
    </aside>,
    document.body,
  );
}

// Fallback-model attribution — a tiny italic note directly UNDER the message actions when the
// server had to fall back to a different model because the user's picked one wasn't available.
// Purely informational; never renders when the selected model actually answered.
function FallbackNote({ info }) {
  if (!info || !info.used) return null;
  const pretty = (id) => (CHAT_MODELS.find((m) => m.id === id)?.label) || id;
  const from = pretty(info.selected);
  const to = pretty(info.used);
  return (
    <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 6, fontStyle: 'italic', opacity: 0.75 }}>
      This response was generated by <strong style={{ fontWeight: 500 }}>{to}</strong> —
      the selected model ({from}) was unavailable, so the fallback answered.
    </div>
  );
}

// Toolbar under a completed assistant answer: copy · like · dislike · regenerate, plus the sources
// pill when the turn used the web. Like/dislike are local UI state for now (no backend wired).
function MessageActions({ copyText, sources, onRegenerate, feedback, onFeedback, onGenerateInitiative, onToggleSources, sourcesActive }) {
  const [copied, setCopied] = useState(false);
  const doCopy = async () => {
    try { await navigator.clipboard.writeText(copyText || ''); } catch { /* clipboard blocked */ }
    setCopied(true); setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="msg__actions">
      <IconButton size="sm" variant="ghost" title={copied ? 'Copied!' : 'Copy'} onClick={doCopy}><ActIcon k={copied ? 'check' : 'copy'} /></IconButton>
      <IconButton size="sm" variant="ghost" title="Good response" onClick={() => onFeedback(feedback === 'up' ? null : 'up')} className={feedback === 'up' ? 'btn--primary' : ''}><ActIcon k="up" /></IconButton>
      <IconButton size="sm" variant="ghost" title="Bad response" onClick={() => onFeedback(feedback === 'down' ? null : 'down')} className={feedback === 'down' ? 'btn--danger' : ''}><ActIcon k="down" /></IconButton>
      {onRegenerate ? <IconButton size="sm" variant="ghost" title="Regenerate response" onClick={onRegenerate}><ActIcon k="regen" /></IconButton> : null}
      {onGenerateInitiative ? (
        <button type="button" className="btn btn--ghost btn--sm" title="Generate an initiative from this conversation" onClick={onGenerateInitiative}>
          <ActIcon k="initiative" /><span>Generate initiative</span>
        </button>
      ) : null}
      {sources && sources.length ? <SourcesPill sources={sources} onToggle={() => onToggleSources(sources)} active={sourcesActive} /> : null}
    </div>
  );
}

// The user's message bubble, with an Edit affordance: click ✎ → inline textarea → Send re-runs the
// (edited) query in place, like Claude/GPT.
function UserBubble({ m, onEdit, canEdit }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(m.text || '');
  const taRef = useRef(null);
  const grow = (el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } };
  useEffect(() => { if (editing && taRef.current) { taRef.current.focus(); grow(taRef.current); } }, [editing]);
  // Send ALWAYS re-runs from this turn (truncate everything after + regenerate) — like Claude/GPT —
  // whether or not the text changed. (The old `t !== m.text` guard made an unchanged-text Send a no-op.)
  const save = () => { const t = val.trim(); if (!t) return; setEditing(false); onEdit(t); };
  const cancel = () => { setEditing(false); setVal(m.text || ''); };
  if (editing) {
    return (
      <div className="msg msg--user">
        <div className="composer__box" style={{ maxWidth: '90%', marginLeft: 'auto' }}>
          <textarea ref={taRef} rows={2} value={val}
            onChange={(e) => { setVal(e.target.value); grow(e.target); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') cancel(); }} />
          <div className="row gap2" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" className="btn btn--ghost btn--sm" onClick={cancel}>Cancel</button>
            <button type="button" className="btn btn--primary btn--sm" onClick={save} disabled={!val.trim()}>Send</button>
          </div>
        </div>
      </div>
    );
  }
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  return (
    <div className="msg msg--user">
      {atts.length ? (
        <div className="row gap2 wrap" style={{ justifyContent: 'flex-end', marginBottom: 6 }}>
          {atts.map((a, i) => (
            <FileCard key={i} f={{ name: a.name, status: 'ready', tokens: a.tokens, mime: a.mime }} />
          ))}
        </div>
      ) : null}
      {m.text ? <div className="msg__bubble">{m.text}</div> : null}
      {canEdit && m.text ? (
        <div className="msg__actions" style={{ justifyContent: 'flex-end' }}>
          <IconButton size="sm" variant="ghost" title="Edit message" onClick={() => { setVal(m.text || ''); setEditing(true); }}><ActIcon k="edit" /></IconButton>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================================
// AGENTIC REASONING TIMELINE (Claude-Code style, ported from the atmos-react reference).
// One boxless <Trace> of <StepRow>s driven by a normalized Step[]. A pure ADAPTER
// layer (LIVE_KIND · deriveChip · deriveBadge · deriveOut · buildSteps) maps the live
// streaming data (m.flow / m.lookupSteps / m.reasoning / m.routeThought) into the
// reference vocabulary WITHOUT touching the backend or the stream contract.
// ============================================================================

// LIVE_KIND: every real backend step.kind → {icon, tool}. `icon` is a real ATMOS_ICONS key;
// `tool` is the mono UPPERCASE backend tool name shown right of the step title. `soft:true`
// renders the reason/skill rail muted (.tstep--reason).
const LIVE_KIND = {
  route:          { icon: 'share',   tool: 'router' },
  reason:         { icon: 'ai',      tool: 'reasoning', soft: true },   // AI sparkle = the model thinking
  think:          { icon: 'ai',      tool: 'reasoning', soft: true },
  // data lookup (their connected records/events)
  scope:          { icon: 'filter',  tool: '_understand' },
  lk_understand:  { icon: 'filter',  tool: '_understand' },
  search:         { icon: 'search',  tool: 'search_records' },
  lk_search:      { icon: 'search',  tool: 'search_records' },
  count:          { icon: 'chart',   tool: 'count' },
  lk_count:       { icon: 'chart',   tool: 'count' },
  classify:       { icon: 'chart',   tool: 'classify' },
  breakdown:      { icon: 'chart',   tool: 'breakdown' },
  retrieve:       { icon: 'search',  tool: 'search_records' },
  sample:         { icon: 'eye',     tool: 'sample' },                  // peek at real records
  distinct_field_values: { icon: 'db', tool: 'distinct_values' },
  field_index:    { icon: 'db',      tool: 'field_index' },
  // web  — search = magnifier, sources found = globe, read a page = document
  web_query:      { icon: 'search',  tool: 'web_search' },
  web_sources:    { icon: 'globe',   tool: 'sources' },
  web_read:       { icon: 'file',    tool: 'read_page' },
  web_factcheck:  { icon: 'check',   tool: 'fact_check' },
  // deep research
  deep_plan:      { icon: 'target',  tool: 'plan' },
  deep_finding:   { icon: 'star',    tool: 'finding' },
  deep_round:     { icon: 'search',  tool: 'research_wave' },
  deep_reflect:   { icon: 'eye',     tool: 'lead_review' },
  // code analysis
  code_search:    { icon: 'search',  tool: 'grep' },
  code_find:      { icon: 'search',  tool: 'glob' },
  code_read:      { icon: 'file',    tool: 'read' },
  code_outline:   { icon: 'grid',    tool: 'outline' },
  code_list:      { icon: 'grid',    tool: 'list_dir' },
  code_bash:      { icon: 'bolt',    tool: 'run_bash' },                // execute a command
  code_clone:     { icon: 'copy',    tool: 'clone_repo' },              // clone = copy a repo
  code_trace:     { icon: 'share',   tool: 'trace' },                   // call graph
  code_semantic:  { icon: 'star',    tool: 'codebase_search' },
  // agent / kg tools
  agent:          { icon: 'bolt',    tool: 'tool_call' },
  tool:           { icon: 'bolt',    tool: 'tool_call' },
  kg_count:       { icon: 'chart',   tool: 'kg_count' },
  kg_breakdown:   { icon: 'chart',   tool: 'kg_breakdown' },
  kg_sample:      { icon: 'eye',     tool: 'kg_sample' },
  kg_classify:    { icon: 'chart',   tool: 'kg_classify' },
  kg_search_records: { icon: 'search', tool: 'kg_search_records' },
  kg_who_is:      { icon: 'users',   tool: 'kg_who_is' },               // a person lookup
  data_lookup:    { icon: 'db',      tool: 'data_lookup' },
  graph:          { icon: 'node',    tool: 'knowledge_graph' },         // KG / investigation / platform
  funnel:         { icon: 'chart',   tool: 'funnel' },
  list:           { icon: 'chart',   tool: 'count' },
  platform_lookup:{ icon: 'grid',    tool: 'platform_lookup' },
  // scrape
  scrape_search:  { icon: 'search',  tool: 'web_scrape_search' },
  scrape_target:  { icon: 'target',  tool: 'target' },
  scrape_confirm: { icon: 'check',   tool: 'confirm_gate' },
  // memory / skill / file / widget / elicit / selfcheck / error
  memory_recall:  { icon: 'archive', tool: 'memory_search' },           // memory = archive/store
  memory_search:  { icon: 'archive', tool: 'memory_search' },
  memory_write:   { icon: 'archive', tool: 'memory_write' },
  file_ocr:       { icon: 'file',    tool: 'ocr_extract' },
  widget:         { icon: 'chart',   tool: 'show_widget' },             // a dashboard/chart
  elicit:         { icon: 'help',    tool: 'ask_user_input' },
  skill:          { icon: 'star',    tool: 'read_skill', soft: true },  // a playbook
  selfcheck:      { icon: 'check',   tool: 'self_verify', soft: true },
  error:          { icon: 'flag',    tool: 'tool_error' },
};
function kindIconFallback(s) {
  const t = (s.title || '').toLowerCase();
  if (/read|reading|page|open|file|doc/.test(t)) return 'file';
  if (/web|url|site|source|link|search the web/.test(t)) return 'globe';
  if (/graph|knowledge|entity|node|connect/.test(t)) return 'node';
  if (/who is|person|people|teammate|user/.test(t)) return 'users';
  if (/memory|recall|remember/.test(t)) return 'archive';
  if (/scop|scan|select|filter|funnel|narrow/.test(t)) return 'filter';
  if (/count|break|tally|total|number|chart|dashboard|metric/.test(t)) return 'chart';
  if (/plan|angle|step/.test(t)) return 'target';
  if (/search|find|look|grep|retriev|integration/.test(t)) return 'search';
  if (/think|reason|consider/.test(t)) return 'ai';
  return 'dots';
}
// RJR investigation stages carry their OWN semantic icon slug (em.stage(…, icon, …)) → map to a real icon
// so each stage row reads distinctly (decompose=share, jury=gavel/check, hypothesize=lightbulb, …).
const INV_ICON = {
  clock: 'clock', brain: 'ai', database: 'db', split: 'share', target: 'target', lightbulb: 'star',
  network: 'node', 'share-nodes': 'node', gavel: 'check', 'magnifying-glass': 'search', 'bar-chart': 'chart',
  ruler: 'chart', calculator: 'chart', 'scale-balanced': 'chart', 'file-pen': 'edit', 'file-lines': 'file',
  compass: 'target', 'compass-expand': 'target', users: 'users', 'user-group': 'users', check: 'check',
  'circle-check': 'check', flag: 'flag', 'triangle-exclamation': 'flag', star: 'star', search: 'search',
};
function liveKind(s) {
  const k = s.kind || '';
  // a step can carry an explicit semantic icon slug (RJR investigation stages) → prefer it so distinct
  // stages get distinct icons instead of every 'graph' step sharing one.
  if (s.icon && INV_ICON[s.icon]) {
    return { icon: INV_ICON[s.icon], tool: (LIVE_KIND[k] && LIVE_KIND[k].tool) || 'investigate' };
  }
  return LIVE_KIND[k] || { icon: kindIconFallback(s), tool: (k || 'step').toLowerCase() };
}

// a small colored dot per file extension — the IDE/Claude-Code touch (premium, theme-consistent)
const _FILE_DOT = { js: '#f0db4f', mjs: '#f0db4f', cjs: '#f0db4f', jsx: '#61dafb', ts: '#3178c6',
  tsx: '#3178c6', py: '#3776ab', css: '#2965f1', scss: '#c69', json: '#9aa', md: '#9aa', go: '#00add8',
  rb: '#cc342d', java: '#e76f00', rs: '#dea584', html: '#e34c26', sh: '#89e051', sql: '#dad' };
function fileDot(path) {
  const ext = String(path || '').split('.').pop().toLowerCase();
  return _FILE_DOT[ext] || 'var(--text-3)';   // unknown ext → a neutral grey dot (never no dot)
}

// deriveTitleChip — a code_* step shows an action VERB as its name + the TARGET as a mono .tcode chip
// (with a file-type dot); a web search shows the query as its name. Everything else keeps its title.
function deriveTitleChip(s) {
  const k = s.kind || '';
  const raw = s.title || s.t || '';
  if (k === 'code_search')  return { title: 'Grep',        chip: s.query ? { txt: s.query } : null };
  if (k === 'code_semantic')return { title: 'Search',      chip: s.query ? { txt: s.query, dot: '#ff7a33' } : null };
  if (k === 'code_find')    return { title: 'Glob',        chip: s.pattern ? { txt: s.pattern } : null };
  if (k === 'code_read')    return { title: 'Read',        chip: s.path ? { txt: s.path, dot: fileDot(s.path) } : null };
  if (k === 'code_outline') return { title: 'Outline',     chip: s.path ? { txt: s.path, dot: fileDot(s.path) } : null };
  if (k === 'code_list')    return { title: 'List',        chip: { txt: s.path || '/' } };
  if (k === 'code_bash')    return { title: 'Run',         chip: s.command ? { txt: '$ ' + s.command } : null };
  if (k === 'code_clone')   return { title: 'Clone repo',  chip: s.url ? { txt: s.url } : null };
  if (k === 'code_trace')   return { title: 'Trace calls', chip: s.symbol ? { txt: s.symbol } : null };
  if (k === 'web_query' || k === 'web_sources') return { title: s.query || raw || 'Web search', chip: s.chip || null };
  if (k === 'web_read')     return { title: raw || `Read ${s.domain || 'page'}`, chip: null };
  return { title: raw, chip: s.chip || null };
}

// deriveBadge — inspect a live step's REAL fields and emit colored .tbadge{tone} pills (good/warn/bad/muted).
// Only emits when a field is actually present, so a running/plain step stays badge-free.
function deriveBadge(s) {
  const k = s.kind || '';
  const out = [];
  // error is signalled by an EXPLICIT state/flag or an unambiguous [TOOL ERROR] marker — NOT by the word
  // "failed" appearing in normal prose (e.g. "recovered after a failed fetch"), which would false-flag.
  const isErr = s.state === 'err' || s.error === true
    || (typeof s.detail === 'string' && /\[TOOL ERROR\]/i.test(s.detail))
    || (typeof s.error === 'string' && s.error.trim());
  if (isErr) { out.push({ txt: String(s.detail || s.error || '[TOOL ERROR]').slice(0, 60), tone: 'bad' }); return out; }
  if (k === 'web_sources') { const n = (s.sources || []).length || s.count; if (n) out.push({ txt: `${n} source${n === 1 ? '' : 's'}`, tone: 'muted' }); }
  if (k === 'web_read') out.push({ txt: s.read === false ? 'not read' : 'read', tone: s.read === false ? 'warn' : 'muted' });
  if (k === 'web_factcheck') {
    const issues = Array.isArray(s.issues) ? s.issues : [];
    if (issues.length) out.push({ txt: `${issues.length} hedge${issues.length === 1 ? '' : 's'}`, tone: 'warn' });
    else out.push({ txt: 'all grounded', tone: 'good' });
  }
  if (k === 'code_search' || k === 'code_semantic') {
    if (s.matches != null) out.push({
      txt: `${s.matches} match${s.matches === 1 ? '' : 'es'}${s.match_files ? ` · ${s.match_files} file${s.match_files === 1 ? '' : 's'}` : ''}${s.capped ? ' · capped' : ''}`,
      tone: s.capped ? 'warn' : 'muted' });
  }
  if (k === 'code_read' && s.total_lines) out.push({ txt: `lines ${s.start_line}–${s.end_line} of ${s.total_lines}`, tone: 'muted' });
  if (k === 'code_find' && s.count != null) out.push({ txt: s.count ? `${s.count} file${s.count === 1 ? '' : 's'}` : 'no files', tone: s.count ? 'muted' : 'warn' });
  if (k === 'code_trace') { const parts = []; if (s.defs_n != null) parts.push(`${s.defs_n} def`); if (s.callers_n != null) parts.push(`${s.callers_n} callers`); if (s.callees_n != null) parts.push(`${s.callees_n} callees`); if (parts.length) out.push({ txt: parts.join(' · '), tone: 'muted' }); }
  if (k === 'code_clone' && (s.file_count || s.size_mb)) out.push({ txt: `${s.file_count || '?'} files${s.size_mb ? ` · ${s.size_mb} MB` : ''}`, tone: 'muted' });
  if (k === 'deep_plan' && (s.subquestions || []).length) out.push({ txt: `${s.subquestions.length} angle${s.subquestions.length === 1 ? '' : 's'}`, tone: 'muted' });
  if (k === 'deep_reflect') { if (s.sufficient) out.push({ txt: 'sufficient', tone: 'good' }); else if ((s.gaps || []).length) out.push({ txt: `${s.gaps.length} gap${s.gaps.length === 1 ? '' : 's'}`, tone: 'warn' }); }
  if (k === 'memory_write') out.push({ txt: 'saved', tone: 'good' });
  if (k === 'scrape_search' && (s.count != null || (s.sources || []).length)) out.push({ txt: `${s.count != null ? s.count : s.sources.length} candidates`, tone: 'muted' });
  if (Array.isArray(s.badge)) return s.badge;
  if (s.badge && typeof s.badge === 'object' && s.badge.txt) out.push(s.badge);
  return out;
}

// deriveOut — map a live step's REAL fields into the reference StepOut shape so <OutBox> renders it.
// Returns null when the step has no rich output (badge/detail alone).
function deriveOut(s) {
  const k = s.kind || '';
  if (s.state === 'err' && (s.detail || s.error)) return { type: 'err', msg: s.detail || s.error, note: s.note };
  if ((k === 'web_sources' || k === 'web_query') && (s.sources || []).length) {
    return { type: 'results', items: s.sources.slice(0, 5).map((r) => ({ title: r.title || r.domain, dom: r.domain, url: r.url, favicon: r.favicon })), more: Math.max(0, (s.sources || []).length - 5) };
  }
  if (k === 'scrape_search' && (s.sources || []).length) {
    return { type: 'candidates', items: s.sources.slice(0, 8).map((r) => ({ title: r.title || r.domain, dom: r.domain, url: r.url, favicon: r.favicon })) };
  }
  // web_read carries the STEP LABEL in `title` ("Reading github.com") and the real PAGE TITLE in `detail`
  // (matching SourcesPanel). Gate on `detail`; the backend intentionally omits a body quote.
  if (k === 'web_read' && (s.url || s.domain)) {
    // clean title: the page's real title if present (not a raw URL), else the domain — never dump the URL
    const t = (s.detail && s.detail !== s.url && !/^https?:\/\//i.test(s.detail)) ? s.detail : (s.domain || 'page');
    return { type: 'page', dom: s.domain || '', favicon: s.favicon, url: s.url || '', title: t };
  }
  if ((k === 'code_search' || k === 'code_semantic') && Array.isArray(s.hits) && s.hits.length) {
    // append :line ONLY when the hit carries one — else a hit with no line rendered "path:undefined".
    return { type: 'matches', items: s.hits.slice(0, 8).map((h) => ({ file: h.line != null ? `${h.file}:${h.line}` : h.file, snip: h.text })) };
  }
  if (k === 'code_read' && Array.isArray(s.lines) && s.lines.length) {
    return { type: 'code', file: s.path, dot: fileDot(s.path), lines: s.lines };
  }
  if (k === 'code_bash' && s.command && (Array.isArray(s.output) || s.exit != null)) {
    return { type: 'bash', cmd: s.command, out: Array.isArray(s.output) ? s.output.slice(0, 20) : undefined, exit: s.exit };
  }
  if (k === 'code_list' && Array.isArray(s.entries) && s.entries.length) {
    return { type: 'tree', items: s.entries.slice(0, 20) };
  }
  if (k === 'code_clone' && (s.repo_name || s.url)) {
    return { type: 'repo', name: s.repo_name || s.url, meta: [s.file_count && `${s.file_count} files`, s.size_mb && `${s.size_mb} MB`, s.language].filter(Boolean).join(' · ') };
  }
  if ((k === 'scope' || k === 'lk_understand') && s.filters && typeof s.filters === 'object') {
    return { type: 'filters', items: Object.entries(s.filters).map(([kk, vv]) => ({ k: kk, v: String(vv) })) };
  }
  if ((k === 'count' || k === 'lk_count' || k === 'kg_count') && s.count != null && (s.count_label || !s.detail)) {
    return { type: 'count', v: String(s.count), l: s.count_label || 'events', note: s.count_note };
  }
  if ((k === 'breakdown' || k === 'classify' || k === 'kg_breakdown' || k === 'funnel') && s.breakdown) {
    const items = Array.isArray(s.breakdown)
      ? s.breakdown.map((b) => ({ l: b.l != null ? b.l : (b.label != null ? b.label : b.name), pct: b.pct, v: String(b.v != null ? b.v : (b.value != null ? b.value : b.count)) }))
      : Object.entries(s.breakdown).map(([l, v]) => ({ l, v: String(v) }));
    const max = Math.max(1, ...items.map((b) => (b.pct != null ? 0 : Number(b.v) || 0)));
    return { type: 'bars', items: items.slice(0, 8).map((b) => ({ ...b, pct: b.pct != null ? b.pct : Math.round(((Number(b.v) || 0) / max) * 100) })) };
  }
  if (k === 'deep_plan' && (s.subquestions || []).length) return { type: 'plan', items: s.subquestions };
  if (k === 'deep_round' && (s.next_queries || []).length) return { type: 'plan', items: s.next_queries };
  if (k === 'deep_finding' && (s.findings || s.detail)) return { type: 'finding', t: s.findings || s.detail, src: s.sub || s.agent };
  if (k === 'deep_reflect' && (s.gaps || []).length) return { type: 'checks', items: s.gaps };
  if (k === 'memory_write' && (s.key || s.value)) return { type: 'fact', k: s.key || 'memory', v: s.value || s.detail };
  if (s.out && typeof s.out === 'object') return s.out;
  return null;
}

const RoHead = ({ icon, label }) => (
  <div className="ro__h"><Icon name={icon} size={12} /><span>{label}</span></div>
);
// The typed output box — each step kind shows its own result shape (ported 1:1 from the reference).
function OutBox({ o }) {
  if (!o) return null;
  switch (o.type) {
    case 'results':
      // Clean CLICKABLE source card (Claude web-search style): one bordered box, each source a clickable
      // ROW with favicon + page title + domain. Capped, with a "+N more" footer.
      return (
        <div className="ro ro-srcs">
          {o.items.map((r, i) => (
            <a key={i} className="ro-src" href={safeHref(r.url)} target="_blank" rel="noopener noreferrer">
              <Favicon src={r.favicon} domain={r.dom} />
              <span className="ro-src__t">{r.title}</span>
              {r.title !== r.dom ? <span className="ro-src__u">{r.dom}</span> : null}
            </a>
          ))}
          {o.more ? <div className="ro-src__more">+{o.more} more source{o.more === 1 ? '' : 's'}</div> : null}
        </div>
      );
    case 'candidates':
      return (
        <div className="ro ro-results">
          {o.items.map((r, i) => (
            <a key={i} className="ro-result" href={safeHref(r.url)} target="_blank" rel="noopener noreferrer">
              <Favicon src={r.favicon} domain={r.dom} />
              <span className="ro-result__t">{r.title}</span><span className="ro-result__u">{r.dom}</span>
            </a>
          ))}
        </div>
      );
    case 'page':
      // a single CLEAN clickable card for a read page: favicon · page title · domain (matches the source card)
      return (
        <a className="ro ro-page" href={safeHref(o.url)} target={o.url ? '_blank' : undefined} rel="noopener noreferrer">
          <Favicon src={o.favicon} domain={o.dom} />
          <span className="ro-page__t">{o.title || o.dom}</span>
          {o.dom && o.title !== o.dom ? <span className="ro-page__u">{o.dom}</span> : null}
        </a>
      );
    case 'filters':
      return <div className="ro ro-filters">{o.items.map((f, i) => <span key={i} className="ro-filter"><b>{f.k}</b>{f.v}</span>)}</div>;
    case 'count':
      return <div className="ro ro-count"><b>{o.v}</b><span>{o.l}</span>{o.note ? <em>{o.note}</em> : null}</div>;
    case 'recall':
      return <div className="ro ro-recall">{o.items.map((m, i) => (
        <div key={i} className="ro-msg"><span className="ro-msg__who">{m.who}</span><span className="ro-msg__t">{m.t}</span><span className="ro-msg__meta">{m.meta}</span></div>))}</div>;
    case 'matches':
      return <div className="ro ro-matches">{o.items.map((m, i) => (
        <div key={i} className="ro-match"><span className="ro-match__f">{m.dot ? <span className="tcode__dot" style={{ background: m.dot }} /> : null}{m.file}</span><code className="ro-match__c">{m.snip}</code></div>))}</div>;
    case 'code':
      return (
        <div className="ro ro-code">
          <div className="ro-code__h">{o.dot ? <span className="tcode__dot" style={{ background: o.dot }} /> : null}{o.file}</div>
          <pre className="ro-code__b">{o.lines.map((l) => <span key={l.n}><span className="ro-code__ln">{l.n}</span>{l.t}{'\n'}</span>)}</pre>
        </div>
      );
    case 'bash':
      return (
        <div className="ro ro-bash">
          <div className="ro-bash__cmd"><span className="ro-bash__p">$</span>{o.cmd}</div>
          {o.out ? <div className="ro-bash__out">{o.out.map((l, i) => <div key={i}>{l}</div>)}</div> : null}
          {o.exit != null ? <div className="ro-bash__exit">exit {o.exit}</div> : null}
        </div>
      );
    case 'repo':
      return <div className="ro ro-repo"><Icon name="share" size={14} /><span className="ro-repo__n">{o.name}</span><span className="ro-repo__m">{o.meta}</span></div>;
    case 'tree':
      return <div className="ro ro-tree">{o.items.map((t, i) => <div key={i} className="ro-tree__row"><Icon name="arrowR" size={12} /><code>{t}</code></div>)}</div>;
    case 'plan':
      return <ol className="ro ro-plan">{o.items.map((p, i) => <li key={i}>{p}</li>)}</ol>;
    case 'finding':
      return <div className="ro ro-finding"><Icon name="star" size={13} /><div><div className="ro-finding__t">{o.t}</div>{o.src ? <div className="ro-finding__s">{o.src}</div> : null}</div></div>;
    case 'ocr':
      return <div className="ro ro-ocr"><RoHead icon="file" label={o.label || 'Extracted blocks'} /><div className="ro-ocr__pages">{o.pages.map((pg, i) => <div key={i} className="ro-ocr__pg">{pg.map((wd, j) => <i key={j} style={{ width: `${wd}%` }} />)}</div>)}</div></div>;
    case 'bars':
      return <div className="ro ro-barlist">{o.label ? <RoHead icon="chart" label={o.label} /> : null}{o.items.map((b, i) => <div key={i} className="ro-bar"><span>{b.l}</span><i style={{ width: `${b.pct}%` }} /><b>{b.v}</b></div>)}</div>;
    case 'funnel':
      return <div className="ro ro-funnel"><span className="ro-funnel__a">{o.from}</span><Icon name="arrowR" size={14} /><span className="ro-funnel__b">{o.to}</span><span className="ro-funnel__l">{o.l || 'nodes kept'}</span></div>;
    case 'hyps':
      return <div className="ro ro-hyps">{o.items.map((h, i) => (<div key={i} className="ro-hyp"><span className="ro-hyp__n">{i + 1}</span><span className="ro-hyp__t">{h.t}</span><span className={`ro-hyp__c ro-hyp__c--${h.tone || 'muted'}`}>{h.c}</span></div>))}</div>;
    case 'claims':
      return <div className="ro ro-claims">{o.items.map((c, i) => <div key={i} className={`ro-claim ro-claim--${c.ok ? 'ok' : 'hedge'}`}><Icon name={c.ok ? 'check' : 'flag'} size={12} /><span>{c.t}</span></div>)}</div>;
    case 'checks':
      return <div className="ro ro-checks">{o.items.map((c, i) => <div key={i} className="ro-check"><Icon name="check" size={12} /><span>{c}</span></div>)}</div>;
    case 'fact':
      return <div className="ro ro-fact"><Icon name="archive" size={13} /><div><div className="ro-fact__k">{o.k}</div><div className="ro-fact__v">{o.v}</div></div></div>;
    case 'err':
      return <div className="ro ro-err"><Icon name="flag" size={13} /><div><div className="ro-err__m">{o.msg}</div>{o.note ? <div className="ro-err__n">{o.note}</div> : null}</div></div>;
    default: return null;
  }
}

const Chip = ({ chip }) => (
  // text wrapped in .tcode__t so a very long chip (e.g. a big grep pattern) ELLIPSIS-truncates instead of
  // pushing the row's badge (30 matches …) off the right edge. Full value stays in the title tooltip.
  <span className="tcode" title={chip.txt}>{chip.dot ? <span className="tcode__dot" style={{ background: chip.dot }} /> : null}<span className="tcode__t">{chip.txt}</span></span>
);
function Badges({ badge }) {
  const arr = Array.isArray(badge) ? badge : (badge ? [badge] : []);
  if (!arr.length) return null;
  return <>{arr.map((x, i) => <span key={i} className={`tbadge${x.tone ? ' tbadge--' + x.tone : ''}`}>{x.txt}</span>)}</>;
}
// One reasoning step — a boxless rail (dot glyph / spinner + continuous line) next to a body
// (name · tcode chip · — sub · mono tool name · badges · confirm · ms · detail · srcs · choices · widget · OutBox).
function StepRow({ s, running, last = false, nested = false }) {
  const kd = liveKind(s);
  // Per-step expandable detail (Claude-Code style): a code-lane step is a COMPACT row you CLICK to reveal
  // its full output (file contents / grep snippets / dir tree / bash) in an inner dropdown, closed by
  // default. Hook declared unconditionally (before any early return) so the order is stable.
  const [xopen, setXopen] = useState(false);
  const st = running ? 'run' : (s.state === 'err' ? 'err' : s.state === 'wait' ? 'wait' : 'done');
  const cls = ['tstep', `tstep--${st}`];
  if (nested) cls.push('tstep--nested');
  if (kd.soft) cls.push('tstep--reason');
  const { title, chip } = deriveTitleChip(s);
  const badges = deriveBadge(s);
  const out0 = deriveOut(s);
  // Code-lane detail (file CONTENTS / grep SNIPPETS / dir TREE / bash) is tucked behind a per-step dropdown
  // — never dumped inline (that sprawl is what made the rows look permanently "open"). These out-types are
  // produced ONLY by code_* steps, so this can't touch the data/web lanes, whose count/bars/source cards
  // ARE the answer and stay always-visible.
  const expandable = !!out0 && (out0.type === 'code' || out0.type === 'matches' || out0.type === 'tree' || out0.type === 'bash');
  const inlineOut = expandable ? null : out0;   // non-code rich output renders inline as before
  // When a code step has no badge to summarize it, synthesize a compact one-liner so the collapsed row still
  // says what it did (line range / match / entry count / command) — the full content lives in the dropdown.
  let summary = null;
  if (expandable && !badges.length) {
    if (out0.type === 'code' && Array.isArray(out0.lines) && out0.lines.length) {
      const a = out0.lines[0].n, b = out0.lines[out0.lines.length - 1].n;
      summary = (a != null && b != null) ? `lines ${a}–${b}` : null;
    } else if (out0.type === 'matches') { const n = out0.items.length; summary = `${n} match${n === 1 ? '' : 'es'}`; }
    else if (out0.type === 'tree') { const n = out0.items.length; summary = `${n} entr${n === 1 ? 'y' : 'ies'}`; }
    else if (out0.type === 'bash') { summary = s.command ? `$ ${s.command}`.slice(0, 56) : 'command'; }
  }
  // don't double-render a detail that already became a badge or an inline OutBox
  const detail = (inlineOut || badges.length) ? null : (summary || s.detail || s.d);
  const ms = s.ms != null ? s.ms : (typeof s.t === 'number' && s.t < 1000 ? s.t * 1000 : null);
  // web sources + read PAGES are rendered by their OutBox cards ('results' / 'page') — never the bare
  // tsrcs strip (that was the DUPLICATE domain list on both web_sources AND web_read).
  // a soft reason row shows the reasoning prose as its title (italic via CSS), no tool/ms chrome
  if (kd.soft && s.kind !== 'skill' && s.kind !== 'selfcheck') {
    return (
      <div className={cls.join(' ')} data-step>
        <div className="tstep__rail"><span className="tstep__dot">{running ? <span className="tspin" /> : <Icon name={kd.icon} size={13} />}</span>{!last && <span className="tstep__line" />}</div>
        <div className="tstep__body"><div className="tstep__detail" style={{ marginTop: 0 }}>{inlineBold(title)}</div></div>
      </div>
    );
  }
  const TopTag = expandable ? 'button' : 'div';
  return (
    <div className={cls.join(' ')} data-step>
      <div className="tstep__rail">
        <span className="tstep__dot">{running ? <span className="tspin" /> : <Icon name={kd.icon} size={13} />}</span>
        {!last && <span className="tstep__line" />}
      </div>
      <div className="tstep__body">
        <TopTag
          type={expandable ? 'button' : undefined}
          className={`tstep__top${expandable ? ' tstep__top--x' : ''}`}
          onClick={expandable ? () => setXopen((v) => !v) : undefined}
          aria-expanded={expandable ? xopen : undefined}
        >
          <span className="tstep__name">{title}{chip ? <> <Chip chip={chip} /></> : null}{s.sub ? <span className="tstep__sub"> — {s.sub}</span> : null}</span>
          <span className="tstep__tool">{kd.tool}</span>
          <Badges badge={badges} />
          {s.confirm ? <span className="tconfirm"><Icon name="clock" size={11} />{s.confirm}</span> : null}
          <span className="tstep__ms">{ms ? `${(ms / 1000).toFixed(1)}s` : ''}</span>
          {expandable ? <Icon name="chevDown" size={12} className="tstep__chev" style={{ transform: xopen ? 'rotate(180deg)' : 'none' }} /> : null}
        </TopTag>
        {detail ? <div className="tstep__detail">{inlineBold(detail)}</div> : null}
        {(s.choices || []).map((g, gi) => <div key={gi} className="tchoices">{g.map((c, ci) => <span key={ci} className={`tchoice${c.sel ? ' tchoice--sel' : ''}`}>{c.label}</span>)}</div>)}
        {s.widget ? (
          <div className="twidget">
            <div className="twidget__h"><Icon name="grid" size={12} />{s.widget.title}</div>
            {s.widget.kpis ? <div className="tkpis">{s.widget.kpis.map((kp, i) => <div key={i} className="tkpi"><b>{kp.v != null ? kp.v : kp.value}</b><span>{kp.l != null ? kp.l : kp.label}</span></div>)}</div> : null}
            {s.widget.bars ? <div className="tbars">{s.widget.bars.map((b, i) => <div key={i} className="tbar"><span>{b.l != null ? b.l : b.label}</span><i style={{ width: `${b.pct || 0}%` }} /><b>{b.v != null ? b.v : b.value}</b></div>)}</div> : null}
          </div>
        ) : null}
        {inlineOut ? <OutBox o={inlineOut} /> : null}
        {expandable ? (
          <div className="tstep__xwrap" data-open={xopen} aria-hidden={!xopen}>
            <div className="tstep__xbody"><OutBox o={out0} /></div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// buildSteps — normalize a live assistant message into the reference Step[] in EXACT stream order.
// PRECEDENCE: m.flow (interleaved think/step) > m.lookupSteps + trailing reasoning. A router thought
// becomes a leading `route` step; each 'think' segment becomes a soft `reason` step. Pure function of
// the persisted render fields → a restored turn produces an identical Step[].
function buildSteps(m) {
  const steps = [];
  const routeTxt = (m.routeThought || '').trim();
  const flow = Array.isArray(m.flow) ? m.flow : null;
  const flowHasContent = flow && flow.some((x) => x && (x.kind === 'step' || (x.text && x.text.trim())));
  // Does this turn actually RUN a tool (a lookup/web/code/agent step)? The router's routing rationale is
  // only useful as a PREAMBLE to such an operation. On a PLAIN CHAT turn (no tools) it's redundant with the
  // model's own reasoning and reads as a confusing SECOND "reasoning" block (the "2 reasoning on hi" bug),
  // so show it ONLY when there are tool steps.
  const hasTools = (flow && flow.some((x) => x && x.kind === 'step')) || ((m.lookupSteps || []).length > 0);
  if (routeTxt && hasTools) steps.push({ kind: 'route', title: routeTxt });
  if (flowHasContent) {
    for (const it of flow) {
      if (it.kind === 'think') { const t = (it.text || '').trim(); if (t) steps.push({ kind: 'reason', title: t }); }
      else if (it.kind === 'step' && it.step) steps.push(it.step);
    }
    return coalesceSteps(steps);
  }
  for (const s of (m.lookupSteps || [])) steps.push(s);
  const reasonTxt = (m.reasoning || '').trim();
  if (reasonTxt) steps.push({ kind: 'reason', title: reasonTxt });
  return coalesceSteps(steps);
}

// Collapse redundant/noisy rows so the timeline reads cleanly (Perplexity/Claude-Code style):
//  • a `web_query` row is redundant once its `web_sources` (same query) arrives — the sources row already
//    shows the query + a compact source strip, so drop the bare query row → ONE row per search.
//  • collapse a run of consecutive identical `reason` bursts (a verbose model re-narrating the same
//    framing each round) into one, so the thinking doesn't stack into a wall.
function coalesceSteps(steps) {
  const srcQ = new Set(steps.filter((s) => s.kind === 'web_sources').map((s) => (s.query || s.title || '').trim()));
  const out = [];
  for (const s of steps) {
    if (s.kind === 'web_query' && srcQ.has((s.query || s.title || '').trim())) continue;   // its sources row covers it
    const prev = out[out.length - 1];
    if (s.kind === 'reason' && prev && prev.kind === 'reason') {
      const a = (prev.title || '').trim().slice(0, 60).toLowerCase();
      const b = (s.title || '').trim().slice(0, 60).toLowerCase();
      if (a && a === b) continue;                                    // exact repeat opener → skip the dup
    }
    out.push(s);
  }
  return out;
}

// Codex-style grouping: collapse a run of ≥3 CONSECUTIVE read-only code ops (grep/read/list/…) into one
// "Explored" disclosure — the single biggest de-clutter on a long code turn. Mutating/heavy ops (Run,
// Clone) always keep their own row, and the LIVE tail is never grouped so its spinner still shows. Other
// lanes are already coalesced to a few rows, so this is a NO-OP for them (guarded on a code_* kind).
const CODE_RO = new Set(['code_search', 'code_semantic', 'code_find', 'code_read', 'code_outline', 'code_list', 'code_trace']);
function summarizeRun(rows) {
  const byVerb = {};
  const order = [];
  for (const s of rows) {
    if (s.kind === 'reason' || s.kind === 'route') continue;   // summary is the TOOL verbs, not narration
    const { title } = deriveTitleChip(s);
    const verb = String(title || s.kind || 'Step').split(' ')[0];
    if (!(verb in byVerb)) order.push(verb);
    byVerb[verb] = (byVerb[verb] || 0) + 1;
  }
  return order.map((v) => (byVerb[v] > 1 ? `${v} ${byVerb[v]}` : v)).join(' · ');
}
function groupCode(rows) {
  // FLAT, Claude-Code style: the code trace shows its steps DIRECTLY under the one "Explored the codebase
  // · N steps" collapse — each step is a compact row with its OWN detail dropdown. The old nested
  // "Explored · N steps" sub-group was a confusing DOUBLE disclosure (you'd expand the trace, then expand
  // "Explored" AGAIN just to see the steps, and "Explored" appeared twice). Removed → one collapse, flat
  // steps, per-step drill-down. Pass-through; kept as a seam (and StepGroup below stays defined) in case a
  // future lane wants folding.
  return rows;
}

// A collapsed "Explored" group of read-only code steps. Reuses StepRow for the body (one shared row
// component) with the per-row rail hidden so the group shows exactly ONE indent spine (stacking rails
// is the explicit anti-pattern). Collapsed by default; expands with a grid-rows height animation.
function StepGroup({ g, last }) {
  const [open, setOpen] = useState(false);
  const n = g.steps.filter((s) => s.kind !== 'reason').length;   // count the TOOL ops, not the narration
  const sum = summarizeRun(g.steps);
  return (
    <div className="tstep tgroup" data-step>
      <div className="tstep__rail"><span className="tstep__dot"><Icon name="search" size={13} /></span>{!last && <span className="tstep__line" />}</div>
      <div className="tstep__body">
        <button type="button" className="tgroup__head" onClick={() => setOpen((v) => !v)}>
          <span className="tstep__name">Explored</span>
          <span className="tstep__tool">{n} steps</span>
          <span className="tgroup__sum">{sum}</span>
          <Icon name="chevDown" size={13} className="tgroup__chev" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
        <div className="tgroup__wrap" data-open={open}>
          <div className="tgroup__body">
            {g.steps.map((s, i) => <StepRow key={s.sid || `${s.kind}-${i}`} s={s} running={false} nested last={i === g.steps.length - 1} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

// The boxless reasoning timeline — settled: "Explored the codebase · N steps" + "X.Xs · N STEPS"
// (collapsible); live: a shimmering label + the running row's spinner (expanded). Body = optional route
// row + StepRows (code runs grouped), OR arbitrary `children` (the investigation RjrTimeline).
function Trace({ steps = [], live, liveLabel = 'Thinking…', settledLabel = null, settledTitle: settledTitleProp = null, stepCount = null, ms, startedAt = null, tag = '', keepOpen = false, children = null }) {
  // Open state DEFAULTS to the phase — expanded while live/keepOpen, COLLAPSED when settled (so a
  // finished code/investigation thinking block is a one-line summary you click to expand, never left
  // hanging open). A user click sets an explicit override; a fresh live→settled cycle clears it so the
  // next run re-follows the default. This is bulletproof vs. the old transition-sniff (which could miss
  // the live→settled edge and leave the dropdown open).
  const [userOverride, setUserOverride] = useState(null); // null = follow default; else the user's choice
  const defaultOpen = live || keepOpen;
  const open = userOverride == null ? defaultOpen : userOverride;
  const prevLive = useRef(live);
  const bodyRef = useRef(null);
  useEffect(() => { if (prevLive.current !== live) { setUserOverride(null); prevLive.current = live; } }, [live]);
  useEffect(() => { if ((open || live) && live && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; });

  const route = steps.find((s) => s.kind === 'route');
  const rows = groupCode(steps.filter((s) => s.kind !== 'route'), live);
  const totalMs = rows.reduce((a, s) => a + (s.ms || (typeof s.t === 'number' && s.t < 1000 ? s.t * 1000 : 0)), 0);
  const headMs = ms != null ? ms : totalMs;
  const lastIdx = rows.length - 1;
  // count is the RAW step count (pre-grouping), so "Explored" over 40 folded reads still reports 42 steps.
  const n = stepCount != null ? stepCount : rows.length;
  // Settled TITLE carries the receipt: an explicit per-lane string (settledTitleProp) wins; else
  // "<settledLabel> · N steps" (code/web/lookup); else a plain "Thought for Ns" reasoning turn.
  const settledTitle = settledTitleProp
    || (children ? `Thought for ${fmtThought(headMs)}`
      : (n ? `${settledLabel || 'Reasoned across'}${settledLabel ? ' ·' : ''} ${n} step${n === 1 ? '' : 's'}` : `Thought for ${fmtThought(headMs)}`));
  // LIVE meta = the isolated ticking clock (proof-of-life; re-renders alone). SETTLED = the duration.
  const settledMeta = children || !n ? '' : fmtDur(headMs).toUpperCase();
  const hasBody = children || route || rows.length;
  const bodyOpen = open || live;   // while live, force open so the auto-scroll-to-newest isn't fighting a collapse
  return (
    <div className={`trace${live ? ' trace--live' : ''}`} data-trace>
      <button type="button" className="trace__head" onClick={() => setUserOverride(!open)}>
        {/* the live state is shown by the shimmering title, the ticking clock, and the running step's spinner. */}
        <span className="trace__title">{live ? liveLabel : settledTitle}</span>
        {live
          ? <span className="trace__meta"><LiveClock startedAt={startedAt} /></span>
          : (settledMeta ? <span className="trace__meta">{settledMeta}</span> : <span className="trace__meta" />)}
        {!live && tag ? <span className="chip chip--mono" style={{ marginLeft: 6 }}>{tag}</span> : null}
        <Icon name="chevDown" size={14} className="trace__chev" style={{ transform: bodyOpen ? 'rotate(180deg)' : 'none' }} />
      </button>
      {hasBody ? (
        // The investigation `children` owns its own reveal/typewriter, so keep the plain mounted+hidden
        // wrapper there. The STEP body gets a grid-rows height animation (smooth collapse, no snap).
        children ? (
          <div className="" data-tracebody hidden={!open} aria-hidden={!open}>{children}</div>
        ) : (
          <div className="trace__bodywrap" data-open={bodyOpen} data-tracebody aria-hidden={!bodyOpen}>
            <div ref={bodyRef} className="trace__body">
              {route ? (
                <div className="trace__route">
                  <span className="trace__route-ic"><Icon name="share" size={13} /></span>
                  <span>{route.title}{route.d ? <> <span className="trace__route-d">{route.d}</span></> : null}</span>
                </div>
              ) : null}
              {rows.map((s, i) => (s.kind === 'code_group'
                ? <StepGroup key={`grp-${s.steps[0] && (s.steps[0].sid || s.steps[0].title) || i}`} g={s} last={i === lastIdx} />
                // STABLE key = the step's own id (sid), so a re-render never remounts an existing row (which
                // would replay its entrance animation → flicker). Fall back to kind+index for id-less reasons.
                : <StepRow key={s.sid || `${s.kind}-${i}`} s={s} running={live && i === lastIdx && s.kind !== 'reason'} last={i === lastIdx} />))}
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}

// Model selector for the chat bar — each model shows its CONTEXT WINDOW so the user can switch by
// need (e.g. MiniMax M3 · 1M for a huge context). `models` = server meta with per-model context.
function ModelPicker({ model, onChange, disabled, models, thinking = null, effort = null, onThinkingChange, onEffortChange }) {
  const [open, setOpen] = useState(false);
  const [fly, setFly] = useState(null);             // 'effort' expanded inside the menu, or null
  const ref = useRef(null);                          // wrapper around the trigger (for outside-click)
  const triggerRef = useRef(null);                   // the button — anchor for fixed positioning
  const menuRef = useRef(null);                      // the menu — for measuring after mount
  // Fixed-position anchoring so the menu can NEVER overflow the viewport. Recomputed on open
  // and whenever the "Thinking effort" expansion changes the natural height.
  const [pos, setPos] = useState(null);              // { left, width, maxHeight, top | bottom }
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setOpen(false); setFly(null);
    };
    const onEsc = (e) => { if (e.key === 'Escape') { setOpen(false); setFly(null); } };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [open]);
  // The menu is PORTALED to document.body (outside the `.app` CSS-zoom container), so
  // getBoundingClientRect's visual/screen coordinates map 1:1 onto position:fixed — no
  // double-zoom. Anchor the menu's RIGHT edge to the trigger's right edge (it sits directly
  // under/over the button), then hard-clamp inside the viewport in BOTH axes.
  useEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const t = triggerRef.current; if (!t) return;
      const r = t.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const margin = 12, gap = 8;
      const width = Math.min(300, vw - 2 * margin);
      let left = Math.round(r.right - width);              // right-align to the trigger
      if (left + width > vw - margin) left = vw - width - margin;
      if (left < margin) left = margin;
      const spaceAbove = r.top - margin;
      const spaceBelow = vh - r.bottom - margin;
      const openUp = spaceAbove >= spaceBelow;             // whichever side has more room
      const maxHeight = Math.max(200, (openUp ? spaceAbove : spaceBelow) - gap);
      const p = { left, width, maxHeight };
      if (openUp) p.bottom = vh - r.top + gap; else p.top = r.bottom + gap;
      setPos(p);
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, fly]);
  const ctxOf = (id) => (models || []).find((x) => x.id === id)?.context;
  const cur = CHAT_MODELS.find((m) => m.id === model) || CHAT_MODELS[0];
  const primaryModels = CHAT_MODELS.filter((m) => m.primary);
  const moreModels = CHAT_MODELS.filter((m) => !m.primary);
  // Claude Code / GPT Codex pattern: FEATURED models shown by default, then a collapsible
  // "More models" section reveals the rest. Auto-expand if the currently-picked model is in the
  // "more" group so the user always sees what's selected without hunting for it.
  const curIsMore = moreModels.some((m) => m.id === model);
  const [showMore, setShowMore] = useState(curIsMore);
  useEffect(() => { if (curIsMore) setShowMore(true); }, [curIsMore, model]);
  // THINKING capability for the selected model (from server meta) → which controls to show + the
  // EFFECTIVE state (the user's choice, or the model's default when un-set/null).
  // Server capability WINS; FALLBACK_THINKING only covers the gap before /api/chat/models answers (or
  // if it never does). The old default here was a capability-less stub — `{can_off:false, levels:[],
  // always_on:true}` — so one failed meta fetch silently stripped the toggle AND every effort level and
  // told the user the model "always reasons". Degrading to the real shape beats degrading to nothing.
  const caps = (models || []).find((x) => x.id === model)?.thinking || FALLBACK_THINKING;
  const effOn = thinking ?? caps.default_on;
  const effLevel = effort ?? caps.default_level;
  const levelLabel = (id) => (EFFORT_LEVELS.find((e) => e.id === id)?.label) || (id ? id[0].toUpperCase() + id.slice(1) : '');
  const levelOpts = EFFORT_LEVELS.filter((e) => (caps.levels || []).includes(e.id));
  const chipLabel = caps.always_on ? 'Thinking'
    : (caps.can_off && !effOn) ? 'Thinking off'
    : (caps.levels || []).length ? levelLabel(effLevel)
    : 'Thinking on';
  const pickLevel = (id) => { onEffortChange?.(id); onThinkingChange?.(true); };   // a level pick implies thinking ON
  const toggleThinking = () => onThinkingChange?.(!effOn);
  const renderModelItem = (m) => {
    const c = ctxOf(m.id);
    const on = m.id === model;
    return (
      <button
        key={m.id}
        type="button"
        role="option"
        aria-selected={on}
        className={`menu__item cw-mdl-item${on ? ' menu__item--on' : ''}`}
        onClick={() => { onChange(m.id); setOpen(false); setFly(null); }}
      >
        <span className="cw-mdl-name">{m.label}</span>
        {m.desc ? <span className="cw-mdl-desc">{m.desc}</span> : null}
        {c ? <span className="cw-mdl-ctx mono">{fmtTokens(c)} ctx</span> : null}
        <span className="cw-mdl-ck">{on ? <Icon name="check" size={14} /> : null}</span>
      </button>
    );
  };
  // The menu is rendered with position:fixed anchored to the trigger via getBoundingClientRect,
  // so it CANNOT escape the viewport regardless of where the composer sits on screen.
  return (
    <div className="composer__model" ref={ref} style={{ position: 'static' }}>
      <button ref={triggerRef} type="button" className="cw-mdl-trigger" onClick={() => { if (!disabled) { setFly(null); setOpen((o) => !o); } }} disabled={disabled} title="Switch model">
        <span className="cw-mdl-cur">{cur.label}</span>
        <span className="cw-mdl-tsep" aria-hidden="true" />
        <span className="cw-mdl-think mono">{chipLabel}</span>
        <Icon name="chevDown" size={12} />
      </button>
      {open && pos && createPortal(
        <div ref={menuRef} className="menu cw-mdl-menu" role="listbox" style={{
          position: 'fixed', left: pos.left, width: pos.width,
          maxHeight: pos.maxHeight,
          ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom }),
          zIndex: 400,
        }}>
          {/* Featured models shown by default; "More models" collapses the deeper ones (Claude/GPT pattern). */}
          <div className="cw-mdl-list">
            {primaryModels.length > 0 && moreModels.length > 0 && (
              <div className="cw-mdl-section">Featured</div>
            )}
            {primaryModels.map(renderModelItem)}
            {moreModels.length > 0 && (
              <>
                <button
                  type="button"
                  className="cw-mdl-more"
                  aria-expanded={showMore}
                  onClick={() => setShowMore((v) => !v)}
                >
                  <Icon name={showMore ? 'chevDown' : 'chevRight'} size={13} />
                  <span>More models</span>
                  <span className="cw-mdl-more-count">{moreModels.length}</span>
                </button>
                {showMore && (
                  <div className="cw-mdl-more-list">
                    {moreModels.map(renderModelItem)}
                  </div>
                )}
              </>
            )}
          </div>
          {/* ── THINKING — flat, toggle-first (GPT-style) ─────────────────────────────────────────
               The old shape buried the ON/OFF switch INSIDE a "Thinking effort" flyout, so the one
               control that actually does anything took two clicks to find and the effort list showed
               even while thinking was off (picking a level then silently implied ON). Now: one labelled
               section, the switch is the FIRST thing, and the effort row only exists when thinking is on
               — off means off, with nothing dangling. Still driven entirely by the server's real
               capability meta (`caps`), so a model that can't be turned off, or has no levels, renders
               only what it truly supports. */}
          <div className="cw-mdl-foot">
            <div className="cw-mdl-think-h">Thinking</div>
            {caps.can_off ? (
              <div className="cw-mdl-think-row">
                <span className="cw-mdl-think-txt">
                  <span className="cw-mdl-think-t">{effOn ? 'On' : 'Off'}</span>
                  <span className="cw-mdl-think-d">
                    {effOn ? 'Reasons before answering' : 'Answers directly — faster'}
                  </span>
                </span>
                <button type="button" role="switch" aria-checked={effOn} aria-label="Extended thinking"
                  className={`switch${effOn ? ' switch--on' : ''}`} onClick={toggleThinking}>
                  <span className="switch__knob" />
                </button>
              </div>
            ) : (
              <div className="cw-mdl-think-row">
                <span className="cw-mdl-think-txt">
                  <span className="cw-mdl-think-t">Always on</span>
                  <span className="cw-mdl-think-d">This model can’t stop reasoning</span>
                </span>
              </div>
            )}
            {/* Effort ONLY when thinking is on — hidden entirely when off, so the menu never offers a
                control that can't apply. */}
            {effOn && levelOpts.length > 0 && (
              <div className="cw-mdl-eff">
                <div className="cw-mdl-eff-h">
                  <span>Effort</span>
                  <span className="cw-mdl-eff-cur mono">{levelLabel(effLevel)}</span>
                </div>
                <div className="cw-mdl-eff-seg" role="radiogroup" aria-label="Thinking effort">
                  {levelOpts.map((e) => (
                    <button key={e.id} type="button" role="radio" aria-checked={effLevel === e.id}
                      title={e.id === caps.default_level ? `${e.label} (default)` : e.label}
                      className={`cw-mdl-eff-b${effLevel === e.id ? ' is-on' : ''}`}
                      onClick={() => pickLevel(e.id)}>
                      {e.label}
                    </button>
                  ))}
                </div>
                <div className="cw-mdl-eff-note">
                  Higher effort is more thorough but slower. The big steps are the ends of the scale —
                  X-High and Max think noticeably longer, and turning thinking off is the fastest.
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

// Find the visualization a [[CHART:key]] marker refers to — match by id or type, with the
// result.charts dict as a fallback. Flexible so the model can reference any chart it emits.
function findViz(result, key) {
  const k = String(key || '').toLowerCase().trim();
  const list = result?.visualizations || [];
  const hit = list.find((v) => String(v.id).toLowerCase() === k || String(v.type).toLowerCase() === k);
  if (hit) return hit;
  const charts = result?.charts || {};
  return charts[key] || charts[k] || null;
}

// Render the investigation answer with its charts: each [[CHART:xxx]] marker becomes the live
// chart inline (via VizPanel — handles timeline/flow/graph/impact/hypotheses), styled as the
// same flat `.ro` receipt used for every other tool-output box in chat (web results, bash output,
// etc.) so it doesn't read as a separate "card" competing with the answer. Any chart the model
// didn't place inline is consolidated into ONE tabbed InvestigationViz panel below (not one boxed
// card per chart — that was the stacked-boxes clutter) so no diagram is lost.
function AnswerWithCharts({ text, result, theme }) {
  const [selectedId, setSelectedId] = useState(null);
  const used = new Set();
  const chart = (viz, key) => {
    if (!viz) return null;
    used.add(viz.id || viz.type);
    return (
      <div className="ro" style={{ margin: '10px 0' }} key={key}>
        {viz.title ? <div className="ro__h">{viz.title}</div> : null}
        <div style={{ padding: 12 }}>
          <VizPanel viz={viz} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
        {viz.reason ? <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '0 12px 10px' }}>{viz.reason}</div> : null}
      </div>
    );
  };
  const parts = String(text || '').split(/(\[\[CHART:[^\]]+\]\])/g);
  const body = parts.map((seg, i) => {
    const m = seg.match(/^\[\[CHART:([^\]]+)\]\]$/);
    if (m) return chart(findViz(result, m[1]), `c${i}`);
    return seg.trim() ? <ChatMarkdown key={`t${i}`} text={seg} theme={theme} /> : null;
  });
  const extras = (result?.visualizations || []).filter((v) => !used.has(v.id || v.type));
  return (
    <div className="msg__answer">
      {body}
      {extras.length > 0 ? <InvestigationViz visualizations={extras} /> : null}
    </div>
  );
}


// Render a STRUCTURED dashboard spec (the model just provides data — KPIs/bars/table — and the frontend
// guarantees a polished, themed result). Far more reliable than asking the model to author HTML.
// The design system re-declared INSIDE the sandboxed widget iframe. The frame runs at an opaque
// "null" origin (sandbox="allow-scripts", no allow-same-origin) so it CANNOT inherit the app's tokens
// or stylesheets — every model-authored dashboard would render unstyled without this. Tokens track the
// Vernais palette (one orange accent) and switch on the iframe's data-theme, so widgets look on-brand
// in both light and dark. (Ported from the pre-strip WIDGET_TOKENS_CSS; retuned to Vernais.)
const WIDGET_TOKENS_CSS = `
:root{
  --accent:#ff6300;--accent-bright:#ff7d29;--accent-weak:rgba(255,99,0,.12);--accent-line:rgba(255,99,0,.28);
  --success:#2f8e5e;--success-weak:rgba(47,142,94,.12);--warning:#b5781d;--warning-weak:rgba(181,120,29,.14);
  --danger:#c0432f;--danger-weak:rgba(192,67,47,.12);--info:#ff6300;--info-weak:rgba(255,99,0,.12);
  --canvas:#ffffff;--pearl:#f7f6f5;--sunken:#efece8;--raised:#ffffff;
  --hairline:rgba(34,23,11,.09);--hairline-2:#d4d0ca;
  --ink:#292929;--ink-2:#6c665e;--ink-3:#9a948c;
  --r-sm:6px;--r-md:8px;--r-lg:10px;--r-pill:9999px;
  --s-1:4px;--s-2:8px;--s-3:12px;--s-4:16px;--s-5:24px;--s-6:32px;
  --t-h1:17px;--t-h2:14px;--t-lg:13px;--t-md:12.5px;--t-sm:12px;--t-xs:10.5px;
  --grad:linear-gradient(90deg,var(--accent),var(--accent-bright));
  --shadow:0 1px 2px rgba(0,0,0,.04);
  --font:"Inter",system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  --mono:"Inter",system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
}
[data-theme="dark"]{
  --accent:#ff7a33;--accent-bright:#ff9152;--accent-weak:rgba(255,122,51,.16);--accent-line:rgba(255,122,51,.34);
  --success:#4cae7a;--success-weak:rgba(76,174,122,.16);--warning:#dbab57;--warning-weak:rgba(219,171,87,.16);
  --danger:#e06a55;--danger-weak:rgba(224,106,85,.16);--info:#ff7a33;--info-weak:rgba(255,122,51,.16);
  --canvas:#100f0e;--pearl:#1c1a17;--sunken:#262320;--raised:#1f1d1a;
  --hairline:rgba(255,247,235,.07);--hairline-2:#403a33;
  --ink:#e4ded4;--ink-2:#a59e92;--ink-3:#767066;
  --shadow:0 1px 2px rgba(0,0,0,.35),0 8px 24px rgba(0,0,0,.4);
}
*{box-sizing:border-box;margin:0;padding:0;}
html,body{background:var(--canvas);color:var(--ink);font-family:var(--font);font-size:var(--t-md);line-height:1.55;-webkit-font-smoothing:antialiased;}
body{padding:12px;}
.dash{max-width:620px;margin:0 auto;display:flex;flex-direction:column;gap:var(--s-3);}
.dash-head{display:flex;flex-direction:column;gap:2px;}
.dash-title,h1{font-size:var(--t-h1);font-weight:640;color:var(--ink);letter-spacing:-.015em;}
.dash-sub{font-size:var(--t-md);color:var(--ink-2);}
h2{font-size:var(--t-h2);font-weight:660;color:var(--ink);letter-spacing:-.01em;}
h3{font-size:var(--t-lg);font-weight:640;color:var(--ink);}
p{color:var(--ink-2);} .muted{color:var(--ink-2);} small,.tiny{color:var(--ink-3);font-size:var(--t-xs);}
a{color:var(--accent);text-decoration:none;} b,strong{color:var(--ink);font-weight:660;}
.section-title{font-family:var(--mono);font-size:var(--t-xs);text-transform:uppercase;letter-spacing:.06em;color:var(--ink-3);font-weight:400;margin-bottom:var(--s-2);}
/* KPI tiles */
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:var(--s-2);}
.kpi{background:var(--pearl);border:1px solid var(--hairline);border-radius:var(--r-sm);padding:var(--s-3);box-shadow:none;display:flex;flex-direction:column;gap:2px;}
.kpi-label{font-size:var(--t-xs);color:var(--ink-3);text-transform:uppercase;letter-spacing:.04em;font-weight:660;}
.kpi-num{font-size:19px;font-weight:680;color:var(--ink);line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums;}
.kpi-sub{font-size:var(--t-xs);color:var(--ink-3);}
.kpi.accent .kpi-num{color:var(--accent);} .kpi.ok .kpi-num,.pos{color:var(--success);} .kpi.bad .kpi-num,.neg{color:var(--danger);}
/* Horizontal bars */
.bars{display:flex;flex-direction:column;gap:var(--s-2);}
.bar-row{display:grid;grid-template-columns:minmax(70px,120px) 1fr auto;align-items:center;gap:var(--s-3);font-size:var(--t-sm);}
.bar-row .lbl{color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.bar-track{height:6px;background:var(--sunken);border-radius:var(--r-sm);overflow:hidden;}
.bar-fill{height:100%;background:var(--grad);border-radius:var(--r-sm);min-width:3px;}
.bar-fill.ok{background:var(--success);} .bar-fill.bad{background:var(--danger);} .bar-fill.warn{background:var(--warning);}
.bar-row .val{color:var(--ink);font-weight:680;font-variant-numeric:tabular-nums;min-width:36px;text-align:right;}
/* Card */
.card{background:var(--pearl);border:1px solid var(--hairline);border-radius:var(--r-sm);padding:var(--s-3);box-shadow:none;}
/* Table */
.tbl{width:100%;border-collapse:collapse;font-size:var(--t-sm);background:var(--pearl);border:1px solid var(--hairline);border-radius:var(--r-sm);overflow:hidden;box-shadow:none;}
.tbl th{text-align:left;padding:5px 9px;background:var(--sunken);color:var(--ink-3);font-weight:660;font-size:var(--t-xs);text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid var(--hairline);}
.tbl td{padding:5px 9px;color:var(--ink);border-bottom:1px solid var(--hairline);vertical-align:top;}
.tbl tr:last-child td{border-bottom:0;} .tbl tbody tr:hover td{background:var(--accent-weak);}
.tbl .num{text-align:right;font-variant-numeric:tabular-nums;font-weight:640;}
/* Pills / tags */
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 10px;border-radius:var(--r-pill);font-size:var(--t-xs);font-weight:680;color:var(--ink-2);background:var(--sunken);border:1px solid var(--hairline);}
.pill.ok{color:var(--success);background:var(--success-weak);border-color:transparent;}
.pill.bad{color:var(--danger);background:var(--danger-weak);border-color:transparent;}
.pill.warn{color:var(--warning);background:var(--warning-weak);border-color:transparent;}
.pill.info{color:var(--info);background:var(--info-weak);border-color:transparent;}
/* layout helpers */
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--s-3);}
.row{display:flex;gap:var(--s-3);align-items:center;flex-wrap:wrap;}
.between{display:flex;justify-content:space-between;align-items:center;gap:var(--s-3);}
[data-prompt]{cursor:pointer;transition:opacity .12s;} [data-prompt]:hover{opacity:.82;}
svg{max-width:100%;height:auto;} code{font-family:var(--mono);font-size:.92em;}
/* Containment: the page body NEVER scrolls horizontally, so nothing can push the widget past the chat
   column (the "box doesn't fit the frame" bug). Wide dashboards/tables scroll inside their own region. */
html,body{max-width:100%;overflow-x:hidden;}
.dash,.kpi-grid,.bars,.tbl,pre{max-width:100%;}
.tbl{display:block;overflow-x:auto;}
/* DEFENSIVE base — bare elements the model emits WITHOUT classes still look clean + readable */
table{width:100%;border-collapse:collapse;font-size:var(--t-sm);}
table th{text-align:left;padding:8px 12px;color:var(--ink-2);border-bottom:1px solid var(--hairline);font-weight:680;}
table td{padding:8px 12px;color:var(--ink);border-bottom:1px solid var(--hairline);}
ul,ol{padding-left:20px;color:var(--ink-2);} li{margin:3px 0;}
hr{border:0;border-top:1px solid var(--hairline);margin:var(--s-3) 0;}
/* DONUT ring (single ratio): style="--p:76" sets the fill % */
.ring{--p:0;--c:var(--accent);width:104px;height:104px;border-radius:50%;display:grid;place-items:center;
  background:conic-gradient(var(--c) calc(var(--p)*1%),var(--sunken) 0);}
.ring .hole{width:76px;height:76px;border-radius:50%;background:var(--pearl);display:grid;place-items:center;
  flex-direction:column;text-align:center;font-size:var(--t-h2);font-weight:740;color:var(--ink);font-variant-numeric:tabular-nums;}
.ring.ok{--c:var(--success);} .ring.bad{--c:var(--danger);} .ring.warn{--c:var(--warning);} .ring.info{--c:var(--info);}
/* LEGEND */
.legend{display:flex;flex-wrap:wrap;gap:var(--s-4);font-size:var(--t-xs);color:var(--ink-2);}
.legend-item{display:inline-flex;align-items:center;gap:6px;}
.dot{width:9px;height:9px;border-radius:3px;background:var(--accent);display:inline-block;flex:none;}
.dot.ok{background:var(--success);} .dot.bad{background:var(--danger);} .dot.warn{background:var(--warning);} .dot.info{background:var(--info);}
/* DELTA chip */
.delta{font-size:var(--t-xs);font-weight:720;display:inline-flex;align-items:center;gap:2px;}
.delta.up{color:var(--success);} .delta.down{color:var(--danger);}
/* full-width PROGRESS bar */
.prog{height:8px;background:var(--sunken);border-radius:var(--r-sm);overflow:hidden;}
.prog>span{display:block;height:100%;background:var(--grad);border-radius:var(--r-sm);}
.prog>span.ok{background:var(--success);} .prog>span.bad{background:var(--danger);}
/* STACKED bar (a single 100%-width row split into segments): style="width:..;background:.." per seg */
.stack{display:flex;height:14px;border-radius:var(--r-sm);overflow:hidden;background:var(--sunken);}
.stack>i{display:block;height:100%;}
`;

function specToHtml(spec) {
  if (!spec || typeof spec !== 'object') return '';
  const esc = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const tone = (t, set) => (set.includes(t) ? ' ' + t : '');
  let h = '<div class="dash">';
  if (spec.title || spec.subtitle) {
    h += '<div class="dash-head">';
    if (spec.title) h += `<div class="dash-title">${esc(spec.title)}</div>`;
    if (spec.subtitle) h += `<div class="dash-sub">${esc(spec.subtitle)}</div>`;
    h += '</div>';
  }
  if (Array.isArray(spec.kpis) && spec.kpis.length) {
    h += '<div class="kpi-grid">';
    for (const k of spec.kpis) {
      h += `<div class="kpi${tone(k.tone, ['ok', 'bad', 'accent', 'warn'])}">`;
      if (k.label) h += `<div class="kpi-label">${esc(k.label)}</div>`;
      h += `<div class="kpi-num">${esc(k.value)}</div>`;
      if (k.sub) h += `<div class="kpi-sub">${esc(k.sub)}</div>`;
      h += '</div>';
    }
    h += '</div>';
  }
  if (Array.isArray(spec.bars) && spec.bars.length) {
    const max = Math.max(1, ...spec.bars.map((b) => Number(b.value) || 0));
    h += '<div class="card"><div class="bars">';
    for (const b of spec.bars) {
      const pct = Math.max(2, Math.round(((Number(b.value) || 0) / max) * 100));
      h += `<div class="bar-row"><span class="lbl">${esc(b.label)}</span><div class="bar-track"><div class="bar-fill${tone(b.tone, ['ok', 'bad', 'warn'])}" style="width:${pct}%"></div></div><span class="val">${esc(b.value)}</span></div>`;
    }
    h += '</div></div>';
  }
  if (spec.table && Array.isArray(spec.table.rows) && spec.table.rows.length) {
    const cols = spec.table.columns || [];
    h += '<table class="tbl"><thead><tr>';
    cols.forEach((c, i) => { h += `<th${i > 0 ? ' class="num"' : ''}>${esc(c)}</th>`; });
    h += '</tr></thead><tbody>';
    for (const row of spec.table.rows) {
      h += '<tr>';
      (row || []).forEach((cell, i) => { h += `<td${i > 0 ? ' class="num"' : ''}>${esc(cell)}</td>`; });
      h += '</tr>';
    }
    h += '</tbody></table>';
  }
  if (spec.note) h += `<p class="muted">${esc(spec.note)}</p>`;
  return h + '</div>';
}

function buildWidgetSrcDoc(widget, theme) {
  const inner = (widget.kind === 'spec' || widget.spec)
    ? specToHtml(widget.spec || {})
    : (widget.kind === 'svg' ? `<div class="cw-w-svg">${widget.code || ''}</div>` : (widget.code || ''));
  // ===========================================================================
  // SECURITY-CRITICAL INVARIANT (SEC-032) — DO NOT WEAKEN.
  // Widget HTML is MODEL-GENERATED / untrusted and runs in an iframe sandboxed
  // with ONLY `sandbox="allow-scripts"` (NO allow-same-origin → opaque "null"
  // origin: no parent-DOM/cookie/localStorage access) plus this strict CSP.
  // The CSP below MUST keep `default-src 'none'` (no network/exfil of any kind),
  // `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`, and the
  // iframe MUST NOT gain `allow-same-origin` or any network/navigation grant.
  // Loosening either the sandbox attr (see <iframe> in WidgetFrame) or this CSP
  // re-opens XSS / data-exfiltration. Any change here needs a security review.
  // ===========================================================================
  // CSP: no network of any kind, only inline styles/scripts + data: images. The sandbox already
  // blocks same-origin, cookies, storage, top-navigation, and forms.
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; "
    + "script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';";
  return `<!doctype html><html data-theme="${theme === 'light' ? 'light' : 'dark'}"><head>`
    + `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<style>${WIDGET_TOKENS_CSS}</style>`
    + `</head><body>${inner}`
    + `<script>(function(){`
    + `window.sendPrompt=function(t){try{parent.postMessage({__atmosWidget:1,type:'sendPrompt',text:String(t==null?'':t)},'*');}catch(e){}};`
    + `function report(){try{var h=Math.min(document.body.scrollHeight,1400);parent.postMessage({__atmosWidget:1,type:'resize',height:h},'*');}catch(e){}}`
    // report on load + via ResizeObserver, PLUS a few delayed reports — on a thread switch the iframe
    // remounts and the bar-chart/table can lay out AFTER the first report, which used to leave the widget
    // collapsed/clipped ("messed up"). The delayed re-reports settle the height after layout completes.
    + `window.addEventListener('load',report);report();setTimeout(report,150);setTimeout(report,500);setTimeout(report,1200);`
    + `try{new ResizeObserver(report).observe(document.body);}catch(e){}`
    + `document.addEventListener('click',function(e){var el=e.target.closest&&e.target.closest('[data-prompt]');if(el){window.sendPrompt(el.getAttribute('data-prompt'));}});`
    + `})();</script></body></html>`;
}

function WidgetFrame({ widget, theme, onPrompt }) {
  const ref = useRef(null);
  const [height, setHeight] = useState(160);
  const lastPromptRef = useRef(0);   // cooldown: a malicious/buggy widget can't flood sendPrompt
  const lastResizeRef = useRef(0);   // throttle: blocks resize-loop layout thrash
  const mountRef = useRef(Date.now()); // block auto-sendPrompt fired on load (before any human gesture)
  const srcDoc = useMemo(() => buildWidgetSrcDoc(widget, theme), [widget.id, widget.code, widget.kind, theme]);
  useEffect(() => {
    const onMsg = (e) => {
      // SECURITY: only messages from THIS sandboxed (opaque "null" origin) frame, tagged ours.
      if (e.origin !== 'null' && e.origin !== window.location.origin) return;
      if (e.source !== ref.current?.contentWindow) return;          // only THIS frame
      const d = e.data; if (!d || d.__atmosWidget !== 1) return;
      const now = Date.now();
      if (d.type === 'sendPrompt' && typeof d.text === 'string') {
        if (now - mountRef.current < 800) return;                   // ignore auto-send-on-load (no gesture)
        if (now - lastPromptRef.current < 1500) return;             // ≤1 follow-up / 1.5s (anti-flood/auto-spam)
        lastPromptRef.current = now;
        const t = d.text.slice(0, 2000).trim(); if (t) onPrompt?.(t);
      } else if (d.type === 'resize' && typeof d.height === 'number') {
        if (now - lastResizeRef.current < 100) return;              // ≤10 resizes/s
        lastResizeRef.current = now;
        setHeight(Math.max(80, Math.min(d.height + 1, 1400)));        // SIZE CAP 1400px (tight to body content)
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [onPrompt]);
  return (
    <div className="card card--fill" style={{ padding: 0, overflow: 'hidden', margin: '10px 0', width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}>
      {widget.title ? <div className="eyebrow" style={{ padding: '10px 14px 0' }}>{widget.title}</div> : null}
      {/* SECURITY-CRITICAL (SEC-032): sandbox MUST stay "allow-scripts" ONLY (no
          allow-same-origin / no network / no navigation grants) — paired with the
          strict CSP in buildWidgetSrcDoc. Do NOT add sandbox tokens. */}
      <iframe ref={ref} title={widget.title || 'dashboard'}
        sandbox="allow-scripts" referrerPolicy="no-referrer"
        srcDoc={srcDoc} style={{ width: '100%', height, border: 0, display: 'block' }} />
    </div>
  );
}

function ElicitCard({ elicit, busy, spent, onChoose }) {
  const done = spent || !!elicit.answered;
  const questions = elicit.questions || [];
  const multi = questions.length > 1;
  const qkey = (q, i) => q.id || q.prompt || `q${i}`;
  const [picks, setPicks] = useState({});
  const [step, setStep] = useState(0);   // wizard cursor (multi-question only)

  // SINGLE question (a yes/no like Include/Skip) → one tap submits immediately, snappy.
  if (!multi) {
    const q = questions[0] || {};
    return (
      <div className="card card--fill" style={{ padding: 12 }} aria-disabled={done || busy}>
        <div className="col gap2">
          {q.prompt ? <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{q.prompt}</div> : null}
          <div className="row gap2 wrap">
            {(q.options || []).map((o) => {
              const val = o.value ?? o.label;
              return (
                <button type="button" key={o.label}
                  className="btn btn--sm"
                  disabled={done || busy} onClick={() => onChoose(val)}>{o.label}</button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // MULTI question → Claude-Code-style STEPPER: one question at a time, pick → Next → Next → Submit.
  // Picks are collected locally; only the final Submit sends ONE combined message (so every answer is kept
  // and nothing is locked prematurely). Back lets the user revise. Submit enables once ALL are answered.
  const cur = Math.min(step, questions.length - 1);
  const q = questions[cur] || {};
  const k = qkey(q, cur);
  const answeredHere = picks[k] != null;
  const isLast = cur === questions.length - 1;
  const allAnswered = questions.every((qq, i) => picks[qkey(qq, i)] != null);
  const submit = () => {
    if (!allAnswered) return;
    const combined = questions
      .map((qq, i) => `${qq.prompt ? qq.prompt.replace(/\s+/g, ' ').trim() + ' → ' : ''}${picks[qkey(qq, i)]}`)
      .join('\n');
    onChoose(combined);
  };
  return (
    <div className="card card--fill" style={{ padding: 12 }} aria-disabled={done || busy}>
      <div className="row gap1" style={{ marginBottom: 10, alignItems: 'center' }}>
        {questions.map((qq, i) => {
          const ans = picks[qkey(qq, i)] != null;
          return <span key={i} className="dot" style={{ background: ans ? 'var(--accent)' : 'var(--hairline)' }} />;
        })}
        <span className="mono faint" style={{ marginLeft: 8, fontSize: 'var(--t-2xs)' }}>Step {cur + 1} of {questions.length}</span>
      </div>
      <div className="col gap2">
        {q.prompt ? <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{q.prompt}</div> : null}
        <div className="row gap2 wrap">
          {(q.options || []).map((o) => {
            const val = o.value ?? o.label;
            return (
              <button type="button" key={o.label}
                className={`btn btn--sm${picks[k] === val ? ' btn--primary' : ''}`}
                disabled={done || busy}
                onClick={() => setPicks((p) => ({ ...p, [k]: val }))}>{o.label}</button>
            );
          })}
        </div>
      </div>
      <div className="row between" style={{ marginTop: 12 }}>
        {cur > 0
          ? <button type="button" className="btn btn--ghost btn--sm" disabled={busy || done}
              onClick={() => setStep(cur - 1)}>← Back</button>
          : <span />}
        {isLast
          ? <button type="button" className="btn btn--accent btn--sm" disabled={!allAnswered || busy || done}
              onClick={submit}>Submit ✓</button>
          : <button type="button" className="btn btn--primary btn--sm" disabled={!answeredHere || busy || done}
              onClick={() => setStep(cur + 1)}>Next →</button>}
      </div>
    </div>
  );
}

// The home/new-chat greeting (Claude-style): a time-of-day greeting + the user's name in the carved
// display face. The name comes from the signed-in user (passed as the userName prop); this
// constant is only the fallback when it's unavailable.
const USER_NAME = 'there';
// Starter-prompt cards (Jollo-style pastel) — four workspace overview prompts, each with
// its own real icon. Click AUTO-SENDS with the right lane so the model retrieves the answer.
const STARTERS = [
  { label: 'Ongoing initiatives',      icon: 'rocket',   tone: 'sage',
    desc: 'See what your team is actively working on right now.',
    prompt: 'What are the ongoing initiatives in this workspace?', lane: 'lookup' },
  { label: 'Connected integrations',   icon: 'plug',     tone: 'mint',
    desc: 'Check which tools are hooked up and syncing.',
    prompt: 'How many integrations are currently connected, and which ones?', lane: 'lookup' },
  { label: 'Latest reports',           icon: 'chart',    tone: 'cream',
    desc: 'Skim the newest reports across your initiatives.',
    prompt: 'What are the latest reports?', lane: 'lookup' },
  { label: 'Summarize',                icon: 'file',     tone: 'blush',
    desc: 'Brief yourself on what changed in your data recently.',
    prompt: 'Summarize what changed in my data recently.', lane: 'lookup' },
];
const firstName = (s) => String(s || '').trim().split(/\s+/)[0] || '';

// Hero heading — rotates every hour among a friendly pool that mixes time-of-day
// greetings with open-ended prompts. Deterministic per hour (no reshuffle while the
// user watches), and time-appropriate (a "Good morning" line never fires at 8pm).
const HERO_LINES_MORNING = [
  "Good morning, {name}",
  "What's on your mind, {name}?",
  "Ready to dive in, {name}?",
];
const HERO_LINES_AFTERNOON = [
  "Good afternoon, {name}",
  "What's on your mind, {name}?",
  "How can I help, {name}?",
];
const HERO_LINES_EVENING = [
  "Good evening, {name}",
  "What's on your mind, {name}?",
  "Let's finish strong, {name}",
];
function heroLine(name) {
  const h = new Date().getHours();
  const bank = h < 12 ? HERO_LINES_MORNING : h < 18 ? HERO_LINES_AFTERNOON : HERO_LINES_EVENING;
  const pick = bank[h % bank.length];
  return pick.replace('{name}', name || USER_NAME);
}

// Claude-style file attachment CARD — filename + a coloured file-type badge (JSON · PDF · DOCX · …).
// Used both in the composer (with a remove ×, live extracting/ready/error state) and on a sent user
// message (read-only). `fileKind` identifies the type from the name/mime for ANY file.
function FileCard({ f, onRemove }) {
  const status = f.status || 'ready';
  const kind = fileKind(f.name, f.mime);
  return (
    <div className="tres" style={{ position: 'relative', paddingRight: onRemove ? 26 : undefined }}
      title={`${f.name}${status === 'error' ? ` — ${f.error || 'could not read'}`
        : status === 'extracting' ? ' — reading…'
        : f.tokens ? ` · ${fmtTokens(f.tokens)} tokens` : ''}${f.truncated ? ' · truncated to fit' : ''}`}>
      {onRemove ? (
        <button type="button" className="btn btn--icon btn--ghost btn--sm" style={{ position: 'absolute', top: 3, right: 3, width: 18, height: 18 }} onClick={onRemove} aria-label="Remove file">
          <Icon name="x" size={12} />
        </button>
      ) : null}
      <span style={{ display: 'inline-flex' }}><Icon name="file" size={20} /></span>
      <span className="strong" style={{ fontSize: 'var(--t-xs)' }}>{shortFileName(f.name)}</span>
      <span className="tres__d">
        {status === 'extracting' ? (
          <span className="row gap1"><span className="tspin" aria-hidden="true" />Reading…</span>
        ) : status === 'error' ? (
          <span style={{ color: 'var(--danger)' }}>Failed</span>
        ) : (
          <span>{kind.label}</span>
        )}
        {f.initiativeUpdate?.applied?.updated ? (
          <span className="chip chip--accent" title={f.initiativeUpdate.applied.summary || 'Updated the initiative'}>↑ Updated initiative</span>
        ) : f.initiativeUpdate ? (
          <span className="chip" title={`Filed in “${f.initiativeUpdate.initiative_name}”`}>Filed to initiative</span>
        ) : null}
      </span>
    </div>
  );
}

const SLASH_COMMANDS = [
  { cmd: 'investigate', label: 'Investigate', hint: 'Deep root-cause analysis over your data', icon: '🔍', apply: { lane: 'investigation' } },
  { cmd: 'lookup', label: 'Look up data', hint: 'A count, slice or breakdown of your data', icon: '📊', apply: { lane: 'lookup' } },
  { cmd: 'web', label: 'Web search', hint: 'Search the public web', icon: '🌐', apply: { lane: 'web' } },
  { cmd: 'scrape', label: 'Web scrape', hint: 'Scrape the web for data, then ask about it', icon: '🕸️', apply: { scrape: true } },
  { cmd: 'research', label: 'Deep research', hint: 'Multi-source web research with citations', icon: '📚', apply: { deep: true, lane: 'web' } },
  { cmd: 'initiatives', label: 'My initiatives', hint: 'Ask about your initiatives (roadmap items)', icon: '⭐', apply: { prefix: 'Regarding my initiatives: ' } },
  { cmd: 'help', label: 'Help', hint: 'What can I ask, and which lane to use?', icon: '❓', apply: { text: 'What can you do, and when should I use investigation vs lookup vs web vs scrape?' } },
];
function slashMatches(draft) {
  if (!draft || draft[0] !== '/' || /\s/.test(draft)) return null;   // only while typing a single /command token
  const q = draft.slice(1).toLowerCase();
  const items = SLASH_COMMANDS.filter((c) => !q || c.cmd.startsWith(q) || c.label.toLowerCase().includes(q));
  return items.length ? items : null;
}
function SlashMenu({ items, active, onPick }) {
  return (
    <div className="menu cw-slash" role="listbox"
      style={{ position: 'absolute', bottom: '100%', left: 0, marginBottom: 6, minWidth: 280, zIndex: 40 }}>
      <div className="eyebrow" style={{ padding: '7px 10px 3px' }}>Commands</div>
      {items.map((c, i) => (
        <button type="button" key={c.cmd} role="option" aria-selected={i === active}
          className={`menu__item${i === active ? ' menu__item--on' : ''}`} onMouseDown={(e) => { e.preventDefault(); onPick(c); }}
          >
          <span aria-hidden="true">{c.icon}</span>
          <span className="menu__item-t">
            <span className="strong">/{c.cmd}</span>
            <span className="faint" style={{ display: 'block', fontSize: 'var(--t-2xs)' }}>{c.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ChatGPT-style colored tool logos — inline SVG so each carries its own brand color like GPT's
// plus-menu icons (neutral paperclip · blue globe · blue telescope · colored marks).
const LOGOS = {
  attach: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <path d="M17.8 9.3l-7.7 7.7a3 3 0 0 1-4.3-4.3l8-8a1.9 1.9 0 0 1 2.7 2.7l-8 8a.8.8 0 0 1-1.1-1.1l7.2-7.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  web: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.4" stroke="#4a8bf0" strokeWidth="1.5" />
      <path d="M3.6 12h16.8M12 3.6c2.6 2.4 2.6 14.4 0 16.8M12 3.6c-2.6 2.4-2.6 14.4 0 16.8" stroke="#4a8bf0" strokeWidth="1.3" />
    </svg>
  ),
  research: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <path d="M3.8 14.4l8.6-3.9 1.7 3.8-8.6 3.9z" fill="#4a8bf0" />
      <path d="M12.9 10l3.4-1.5 1.4 3.2-3.4 1.5z" fill="#3877dd" />
      <path d="M6.6 17.2l1.6 3.4M9.6 16l1.4 4.6" stroke="#4a8bf0" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  investigate: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6" stroke="#6a5cff" strokeWidth="1.6" />
      <circle cx="10.5" cy="10.5" r="2.3" fill="#6a5cff" />
      <path d="m15 15 4.4 4.4" stroke="#6a5cff" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  ),
  data: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <path d="M5 20V13M10 20V5M15 20v-8M20 20V8" stroke="#12a594" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  ),
  scrape: (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <circle cx="6" cy="7" r="2.1" stroke="#9b5cf0" strokeWidth="1.5" />
      <circle cx="18" cy="7" r="2.1" stroke="#9b5cf0" strokeWidth="1.5" />
      <circle cx="12" cy="17" r="2.1" stroke="#9b5cf0" strokeWidth="1.5" />
      <path d="M7.7 8.7l3 6.6M16.3 8.7l-3 6.6M8 7h8" stroke="#9b5cf0" strokeWidth="1.4" />
    </svg>
  ),
};

// "+" tools dropdown in the composer (Attach file · lanes · Deep research · AI Web scraping). All tools
// live IN the menu; the SELECTED one renders as a pill at the bottom of the bar (see ToolChip below).
function PlusMenu({ deepResearch, setDeepResearch, scrape, setScrape, forceLane, setForceLane, onAttach, disabled }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const searchRef = useRef(null);
  useEffect(() => {
    if (!open) { setQ(''); return undefined; }
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [open]);
  // ONE tool at a time: picking a lane clears deep/scrape (and re-clicking the active lane turns it off);
  // turning on deep/scrape clears the forced lane. So at most one of the five is ever active.
  // every tool selection CLOSES the menu (GPT behavior) — pick a lane / toggle deep / toggle scrape.
  const pickLane = (lane) => { setForceLane((c) => (c === lane ? null : lane)); setDeepResearch(false); setScrape(false); setOpen(false); };
  const toggleDeep = () => { setDeepResearch((v) => { const nv = !v; if (nv) { setForceLane(null); setScrape(false); } return nv; }); setOpen(false); };
  const toggleScrape = () => { setScrape((v) => { const nv = !v; if (nv) { setForceLane(null); setDeepResearch(false); } return nv; }); setOpen(false); };
  // tool catalog (data-driven so the bottom search can filter it, ChatGPT-style). `grp` groups rows so
  // separators only show when NOT searching.
  const tools = [
    { grp: 0, logo: LOGOS.attach, label: 'Attach file', desc: 'Upload from computer', on: false, run: () => { onAttach(); setOpen(false); } },
    { grp: 1, logo: LOGOS.investigate, label: 'Investigation', desc: 'Deep root-cause over your data', on: forceLane === 'investigation', run: () => pickLane('investigation') },
    { grp: 1, logo: LOGOS.data, label: 'Data lookup', desc: 'Pull a number or slice', on: forceLane === 'lookup', run: () => pickLane('lookup') },
    { grp: 1, logo: LOGOS.web, label: 'Web search', desc: 'Find real-time news & info', on: forceLane === 'web', run: () => pickLane('web') },
    { grp: 2, logo: LOGOS.research, label: 'Deep research', desc: 'Get a detailed report', on: deepResearch, run: toggleDeep },
    { grp: 2, logo: LOGOS.scrape, label: 'AI Web scraping', desc: 'Scrape sites for live data', on: scrape, run: toggleScrape },
  ];
  const norm = q.trim().toLowerCase();
  const shown = tools.filter((t) => !norm || t.label.toLowerCase().includes(norm) || t.desc.toLowerCase().includes(norm));
  // ChatGPT-style row: icon · bold label · inline muted description, active tools get a trailing check.
  const Row = (t, i) => (
    <Fragment key={t.label}>
      {!norm && i > 0 && t.grp !== shown[i - 1].grp ? <div className="menu__sep" /> : null}
      <button type="button" role="menuitem" className={`menu__item cw-tool-item${t.on ? ' menu__item--on' : ''}`} onClick={t.run}>
        <span className="cw-tool-ic">{t.logo}</span>
        <span className="cw-tool-label">{t.label}</span>
        <span className="cw-tool-desc">{t.desc}</span>
        <span className="cw-tool-ck">{t.on ? <Icon name="check" size={14} /> : null}</span>
      </button>
    </Fragment>
  );
  return (
    <div className="cw-plus-wrap" ref={ref}>
      <IconButton size="sm" variant="ghost" onClick={() => !disabled && setOpen((o) => !o)} disabled={disabled} aria-label="Add files and tools" title="Add files and tools">
        <Icon name="plus" size={16} />
      </IconButton>
      {open && (
        <div className="menu cw-plus-menu" role="menu" style={{ position: 'absolute', left: 0, right: 0, bottom: '100%', marginBottom: 8, zIndex: 40 }}>
          <div className="cw-plus-list">
            {shown.length ? shown.map(Row) : <div className="cw-plus-empty">No matching tools</div>}
          </div>
          <div className="cw-plus-search">
            <Icon name="search" size={15} />
            <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type to search plugins, files &amp; skills" aria-label="Search tools" />
          </div>
        </div>
      )}
    </div>
  );
}

// The SELECTED tool rendered as a pill at the BOTTOM of the bar, next to "+" (Gemini-style). Click × to
// turn it off. Only the active tool(s) show — nothing when none is selected.
function ToolChip({ icon, label, onClear }) {
  return (
    <span className="chip chip--accent" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <Icon name={icon} size={12} />
      <span>{label}</span>
      <button type="button" style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', lineHeight: 1 }} onClick={onClear} aria-label={`Turn off ${label}`}>×</button>
    </span>
  );
}

// ── Persistent right-hand CONTEXT rail — live workspace intelligence, not filler. ──────────────────
// Four working sections: THIS CONVERSATION (the active thread's grounded state — last case file's
// confidence / root cause / metric, derived client-side), KNOWLEDGE GRAPH (live /api/graph/meta pulse
// + jump to Graph/Data), INITIATIVES (live list — click deep-links into the initiative), and
// CONNECTED SOURCES (real brand logos + record counts; click asks about that tool). Collapse hides it
// via the `.chat.rail-collapsed .split__rail` rule (views.css).
function RailSection({ title, chip, children }) {
  return (
    <details className="rail-sec" open>
      <summary className="rail-sec__h">
        <span className="rail-sec__hl">
          <span className="rail-sec__caret"><Icon name="chevDown" size={13} /></span>
          <span className="eyebrow">{title}</span>
        </span>
        {chip}
      </summary>
      <div className="rail-sec__body">{children}</div>
    </details>
  );
}

const fmtK = (n) => {
  const v = Number(n || 0);
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}K` : String(v);
};
// stage palette — mirrors InitiativesPage STAGE_META so chat + initiatives read the same
const RAIL_STAGE = {
  identify: '#5b6ee1', validate: '#0e8a9b', decide: '#7a5bd8', act: '#b8862f', measure: '#2f9e6b',
};

function ContextRail({ onAsk, onNavigate, thread }) {
  const [sources, setSources] = useState(null);   // connected integrations, null while loading
  const [kg, setKg] = useState(null);             // /api/graph/meta — live KG pulse
  const [inits, setInits] = useState(null);       // live initiatives
  const [refreshedAt, setRefreshedAt] = useState(0);

  useEffect(() => {
    let live = true;
    getCatalog()
      .then((c) => {
        if (!live) return;
        const all = (c && c.integrations) || [];
        setSources(all.filter((i) => i.has_credentials || i.status === 'connected'));
      })
      .catch(() => { if (live) setSources([]); });
    getGraphMeta()
      .then((m) => { if (live) setKg(m && m.totals ? m : { totals: null }); })
      .catch(() => { if (live) setKg({ totals: null }); });
    listInitiatives()
      .then((r) => { if (live) setInits((r.items || []).filter((x) => !x.archived)); })
      .catch(() => { if (live) setInits([]); });
    return () => { live = false; };
  }, [refreshedAt]);

  // What THIS thread has established — zero-cost client-side digest of its messages.
  const digest = useMemo(() => {
    const msgs = (thread && thread.messages) || [];
    let questions = 0, invs = 0, tools = 0, lastInv = null;
    msgs.forEach((m) => {
      if (m.role === 'user') { questions += 1; return; }
      if (m.kind === 'investigation') { invs += 1; if (m.result) lastInv = m.result; return; }
      if ((m.lookupSteps && m.lookupSteps.length) || (m.flow && m.flow.length)) tools += 1;
    });
    let topHyp = null;
    if (lastInv && Array.isArray(lastInv.hypotheses) && lastInv.hypotheses.length) {
      const rank = { high: 0, medium: 1, low: 2 };
      topHyp = [...lastInv.hypotheses].sort((a, b) => (rank[a.assessment] ?? 3) - (rank[b.assessment] ?? 3))[0];
    }
    return { questions, invs, tools, lastInv, topHyp };
  }, [thread]);

  const list = sources || [];
  const totals = kg && kg.totals;
  const topicCount = useMemo(() => {
    if (!kg || !Array.isArray(kg.node_types)) return 0;
    return kg.node_types
      .filter((t) => t.type === 'topic' || t.type === 'umbrella')
      .reduce((s, t) => s + (t.count || 0), 0);
  }, [kg]);
  const openInitiative = (id) => {
    try { window.dispatchEvent(new CustomEvent('atmos-open-initiative', { detail: { id } })); } catch { /* noop */ }
  };
  const tm = digest.lastInv && digest.lastInv.tracking_metric;
  const tmName = tm && (tm.metric_name || tm.name);
  const CONF_TONE = { high: 'success', medium: 'warn', low: 'danger' };

  return (
    <aside className="split__rail" id="chatrail" aria-label="Context">
      {/* single open/close control lives in the chat topbar (the panelRight toggle) — no duplicate in-rail button */}
      <div className="rail-top">
        <span className="eyebrow">Context</span>
        <button type="button" className="ctxr-refresh" title="Refresh context" aria-label="Refresh context" onClick={() => setRefreshedAt(Date.now())}>
          <Icon name="refresh" size={12} />
        </button>
      </div>

      {/* ── THIS CONVERSATION — the grounded state of the active thread ── */}
      <RailSection
        title="This conversation"
        chip={digest.invs ? <span className="chip chip--mono">{digest.invs} case file{digest.invs === 1 ? '' : 's'}</span> : null}
      >
        {digest.lastInv ? (
          <div className="ctxr-case">
            <div className="ctxr-case__head">
              <span className={`ctxr-conf ctxr-conf--${CONF_TONE[digest.lastInv.confidence] || 'muted'}`}>
                <span className="ctxr-conf__dot" />{digest.lastInv.confidence || 'n/a'} confidence
              </span>
              {digest.lastInv.events && digest.lastInv.events.total_events ? (
                <span className="ctxr-case__n">{digest.lastInv.events.total_events} events</span>
              ) : null}
            </div>
            {digest.topHyp ? <p className="ctxr-case__hyp">{digest.topHyp.statement}</p> : null}
            {tmName ? (
              <div className="ctxr-metric" title={tm.definition || ''}>
                <span className="ctxr-metric__ico"><Icon name="chart" size={11} /></span>
                <span className="ctxr-metric__name">{tmName}</span>
                {tm.value_display ? <span className="ctxr-metric__v">{tm.value_display}</span> : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="ctxr-quiet">
            {digest.questions > 0
              ? 'No case file yet in this thread — ask a “why” question to open an investigation.'
              : 'A fresh thread. Everything the AI establishes here shows up in this panel.'}
          </div>
        )}
        <div className="ctxr-counters">
          <span><b>{digest.questions}</b> question{digest.questions === 1 ? '' : 's'}</span>
          <span><b>{digest.invs}</b> investigation{digest.invs === 1 ? '' : 's'}</span>
          <span><b>{digest.tools}</b> tool run{digest.tools === 1 ? '' : 's'}</span>
        </div>
      </RailSection>

      {/* ── KNOWLEDGE GRAPH — the live brain answers are grounded in ── */}
      <RailSection title="Knowledge graph" chip={totals ? <span className="chip chip--mono">{fmtK(totals.nodes)} nodes</span> : null}>
        {kg === null ? (
          <div className="ctxr-quiet">Loading…</div>
        ) : totals && totals.nodes > 0 ? (
          <>
            <div className="ctxr-kg">
              <div className="ctxr-kg__cell"><b>{fmtK(totals.signals)}</b><span>signals</span></div>
              <div className="ctxr-kg__cell"><b>{fmtK(totals.entities)}</b><span>entities</span></div>
              <div className="ctxr-kg__cell"><b>{fmtK(topicCount)}</b><span>topics</span></div>
              <div className="ctxr-kg__cell"><b>{fmtK(totals.edges)}</b><span>links</span></div>
            </div>
            <div className="ctxr-actions">
              {/* ONE action, not two. 'graph' is NOT a nav section — the validation graph is a tab of
                  Data, so "Explore graph" fell through the shell's section switch and stranded the
                  caller. Its only honest destination is the Data section, which the neighbouring
                  button already opened; two identical affordances is worse than one. Restore a
                  separate graph entry only once DataPage accepts a `tab: 'graph'` deep-link. */}
              <button type="button" className="ctxr-act" onClick={() => onNavigate && onNavigate('data')}>
                <Icon name="db" size={12} />Browse data
              </button>
            </div>
          </>
        ) : (
          <div className="ctxr-quiet">The graph is empty — run the AI Brain from Integrations to build it.</div>
        )}
      </RailSection>

      {/* ── INITIATIVES — jump from a chat finding straight into the work ── */}
      <RailSection title="Initiatives" chip={inits && inits.length ? <span className="chip chip--mono">{inits.length}</span> : null}>
        {inits === null ? (
          <div className="ctxr-quiet">Loading…</div>
        ) : inits.length === 0 ? (
          <div className="ctxr-quiet">None yet — a finished investigation becomes one in a click.</div>
        ) : (
          <>
            {inits.slice(0, 4).map((it) => {
              const stage = String(it.stage || 'identify').toLowerCase();
              const col = RAIL_STAGE[stage] || 'var(--text-3)';
              const pct = it.confidence_pct != null ? Math.round(it.confidence_pct) : null;
              return (
                <button key={it.id} type="button" className="ctxr-init" onClick={() => openInitiative(it.id)} title={it.name}>
                  <span className="ctxr-init__top">
                    <span className="ctxr-init__dot" style={{ background: col }} />
                    <span className="ctxr-init__name">{it.name || 'Untitled initiative'}</span>
                    {pct != null ? <span className="ctxr-init__conf">{pct}%</span> : null}
                  </span>
                  <span className="ctxr-init__sub">
                    <span className="ctxr-init__stage" style={{ color: col }}>{stage}</span>
                    {it.human_id ? <span className="ctxr-init__id">{it.human_id}</span> : null}
                    <span className="ctxr-init__bar"><span style={{ width: `${Math.max(3, pct || 0)}%`, background: col }} /></span>
                  </span>
                </button>
              );
            })}
            <button type="button" className="ctxr-more" onClick={() => onNavigate && onNavigate('initiatives')}>
              View all initiatives<Icon name="arrowR" size={12} />
            </button>
          </>
        )}
      </RailSection>

      {/* ── CONNECTED SOURCES — what the AI can reach; click to ask about one ── */}
      <RailSection title="Connected sources" chip={<span className="chip chip--mono">{list.length}</span>}>
        {sources === null ? (
          <div className="ctxr-quiet">Loading…</div>
        ) : list.length === 0 ? (
          <div className="ctxr-quiet">No sources connected yet.</div>
        ) : (
          <>
            {list.map((s) => (
              <button
                key={s.slug || s.name} type="button" className="ctxr-src"
                title={`Ask what changed in ${s.name}`}
                onClick={() => onAsk(`What changed in ${s.name} recently?`)}
              >
                <BrandLogo name={s.slug || s.name} size={18} />
                <span className="ctxr-src__name">{s.name}</span>
                <span className="ctxr-src__meta">
                  <span className="dot dot--success" />
                  {s.raw_count ? <span className="ctxr-src__n">{fmtK(s.raw_count)}</span> : 'live'}
                </span>
              </button>
            ))}
            <button type="button" className="ctxr-more" onClick={() => onNavigate && onNavigate('integrations')}>
              Manage sources<Icon name="arrowR" size={12} />
            </button>
          </>
        )}
      </RailSection>
    </aside>
  );
}

// North-star tracking metric surfaced by an in-loop deep_investigate — a compact card under the answer.
function TrackingMetricCard({ metric }) {
  if (!metric) return null;
  const val = metric.value_display || (metric.value != null ? String(metric.value) : '');
  return (
    <div className="cw-metric">
      <div className="cw-metric__eyebrow">North-star metric</div>
      <div className="cw-metric__row">
        <span className="cw-metric__name">{metric.name || 'Tracking metric'}</span>
        {val ? <span className="cw-metric__val">{val}</span> : null}
      </div>
      {metric.definition ? <div className="cw-metric__def">{metric.definition}</div> : null}
      {metric.formula ? <div className="cw-metric__formula">{metric.formula}</div> : null}
    </div>
  );
}

export default function ChatView({ thread, loading, busy, model, onModelChange, thinking = null, effort = null, onThinkingChange, onEffortChange, panelCollapsed, onTogglePanel, railCollapsed = false, onToggleRail, onSend, onStop, onRegenerate, onEditResend, feedback = {}, onFeedback, meter, models, theme, onToggleTheme, userName, onElicitAnswered, onInvestigateProduct, onGenerateInitiative, onNavigate }) {
  const messages = thread?.messages || [];
  // a widget click or an elicit choice feeds the SAME composer send path (just a normal chat turn)
  const sendFollowUp = useCallback((text) => {
    if (busy) return;                                  // guard double-submit
    if (text && text.trim()) onSend(text.trim());
  }, [busy, onSend]);
  const scrollRef = useRef(null);
  const taRef = useRef(null);
  const stickRef = useRef(true); // auto-stick to bottom only while the user is already at the bottom
  const [draft, setDraft] = useState('');
  const [showJump, setShowJump] = useState(false);
  // `sent` keeps the starter chips hidden from the moment you hit send until the conversation
  // actually renders — otherwise clearing the textarea un-hides them and they "pop back in" during
  // the ~1-2s thread-create (AI-naming) gap, only to vanish when the messages appear.
  const [sent, setSent] = useState(false);
  useEffect(() => { if (messages.length > 0 && sent) setSent(false); }, [messages.length, sent]);
  // Auto-grow the composer to fit its text (up to max-height); keeps overflow HIDDEN while short so
  // no scrollbar shows on the empty/one-line input, then switches to a scrollbar past the cap.
  const growComposer = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  };
  useEffect(() => { growComposer(taRef.current); }, [draft]);
  // time-of-day greeting — computed SYNCHRONOUSLY in a lazy initializer so it's right on the FIRST
  // paint (no "Hello → Good evening" flash on reload). Same TZ on server+client (local app).
  const [greeting] = useState(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  });
  const [deepResearch, setDeepResearch] = useState(false);   // chat-bar "Deep research" toggle
  const [scrape, setScrape] = useState(false);               // chat-bar "AI Web scraping" toggle
  // Manual LANE OVERRIDE button: forces this turn's lane past the auto-router. One at a time
  // ('investigation' | 'lookup' | 'web' | null); selecting one also clears deep/scrape (see PlusMenu).
  const [forceLane, setForceLane] = useState(null);
  const [slashIdx, setSlashIdx] = useState(0);               // active item in the / command palette
  const [cmdChip, setCmdChip] = useState(null);              // a picked /command shown as a blue token in the input
  const [srcPanel, setSrcPanel] = useState(null);            // { id, sources } of the open Sources panel, or null
  const srcPanelRef = useRef(null); srcPanelRef.current = srcPanel;   // latest, for the toggle callback
  // clicking a turn's pill TOGGLES the panel: close it if it's already showing THIS turn, else open it
  // (or swap to a different turn's sources). Toggle-close is instant — the ✕/Escape carry the slide-out.
  const toggleSources = useCallback((id, sources) => {
    const cur = srcPanelRef.current;
    setSrcPanel(cur && cur.id === id ? null : { id, sources });
  }, []);
  // the Sources panel is scoped to the CURRENT thread — close it when the user switches threads (its
  // contents belong to a specific turn, so it shouldn't linger over a different conversation).
  useEffect(() => { setSrcPanel(null); }, [thread?.id]);
  // same for the "jump to bottom" button: it's driven by scroll POSITION, which is meaningless on a
  // brand-new/different thread (nothing scrolled yet) — without this it could carry over `true` from
  // wherever the user had scrolled to in the PREVIOUS chat and flash on the new one before any scroll.
  useEffect(() => { stickRef.current = true; setShowJump(false); }, [thread?.id]);
  const fileRef = useRef(null);                              // hidden <input type=file> for Attach file
  const fileIdRef = useRef(0);                               // stable per-chip id
  const [files, setFiles] = useState([]);                    // attachments: {id,name,size,status,text,tokens,chars,truncated,error}
  const last = messages[messages.length - 1];
  const lastStages = last?.stages ? last.stages.length : 0;
  const lastSteps = last?.lookupSteps ? last.lookupSteps.length : 0;
  // a step's CONTENT grows on an UPSERT (web sources fill in, details/findings stream) without the
  // step COUNT changing — so track a size signature too, else the web-search timeline won't auto-scroll.
  const lastStepsSig = last?.lookupSteps
    ? last.lookupSteps.reduce((n, s) => n + (s.sources ? s.sources.length : 0) + (s.detail ? s.detail.length : 0), lastSteps)
    : 0;
  const lastStagesSig = last?.stages ? last.stages.reduce((n, s) => n + (s.cot ? s.cot.length : 0), lastStages) : 0;

  // stick to bottom as messages arrive AND as the last message streams (text / reasoning /
  // investigation steps / lookup steps grow) — but only if the user hasn't scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, thread?.id, last?.text, last?.reasoning, lastStages, lastSteps, lastStepsSig, lastStagesSig]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickRef.current = near;
    setShowJump(!near);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    stickRef.current = true;
    setShowJump(false);
  };

  // auto-grow the textarea — and only show its scrollbar once the text exceeds the max height
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
    ta.style.overflowY = ta.scrollHeight > 200 ? 'auto' : 'hidden';
  }, [draft]);

  // Attach → extract: each picked file shows as a chip in 'extracting' state, then the server
  // (Kreuzberg) returns its text and the chip flips to 'ready' (token count) or 'error'. The
  // extracted text is sent to the model on submit so it can actually read the file.
  const addFiles = (picked) => {
    const items = picked.map((f) => ({ id: `f${fileIdRef.current++}`, name: f.name, size: f.size, status: 'extracting' }));
    setFiles((p) => [...p, ...items]);
    items.forEach((it, i) => {
      // pass the active thread id: if this chat thread produced an initiative, the server reads the file
      // into it and (if the data is fresh & relevant) updates the initiative — surfaced via initiative_update.
      extractFile(picked[i], undefined, thread?.id).then((res) => {
        setFiles((p) => p.map((x) => (x.id !== it.id ? x : (
          res && res.ok && res.text
            ? { ...x, status: 'ready', text: res.text, tokens: res.tokens, chars: res.chars, truncated: res.truncated, initiativeUpdate: res.initiative_update || null }
            : { ...x, status: 'error', error: (res && res.error) || 'could not read file' }
        ))));
      });
    });
  };

  const extracting = files.some((f) => f.status === 'extracting');
  const readyFiles = files.filter((f) => f.status === 'ready' && f.text);
  const chipText = cmdChip?.apply?.text;   // a /command (e.g. /help) that can send on its own
  const canSend = !busy && !extracting && (!!draft.trim() || readyFiles.length > 0 || !!chipText);

  const submit = () => {
    if (!canSend) return;
    const attachments = readyFiles.map((f) => ({ name: f.name, text: f.text, chars: f.chars, tokens: f.tokens }));
    // an attached /command token directs THIS message (one-shot): a lane (investigation/lookup/web),
    // scrape/deep, a `prefix` folded into what the user typed, or a canned `text` when nothing was typed.
    const ap = cmdChip?.apply || {};
    let v = draft.trim();
    if (ap.prefix) v = (ap.prefix + draft).trim();
    else if (ap.text && !v) v = ap.text;
    const useDeep = ap.deep || deepResearch;
    const useScrape = ap.scrape || scrape;
    const useLane = ap.lane || forceLane;
    onSend(v, useDeep, attachments, null, useScrape ? 'scrape' : useLane);
    setSent(true);  // keep the chips hidden through the send→render gap (see `sent`)
    setDraft('');
    setFiles([]);
    setCmdChip(null);   // a /command is one-shot — applies to this message, then clears
    requestAnimationFrame(() => { if (taRef.current) taRef.current.style.height = 'auto'; });
  };
  const slashItems = slashMatches(draft);
  const runSlash = (c) => {
    // every command attaches as a blue /command token (Claude-style); it never dumps text into the input
    setCmdChip(c); setForceLane(null); setScrape(false); setDeepResearch(false); setDraft('');
    setSlashIdx(0); requestAnimationFrame(() => taRef.current?.focus());
  };
  const removeChip = () => { setCmdChip(null); requestAnimationFrame(() => taRef.current?.focus()); };
  const onKeyDown = (e) => {
    if (slashItems) {   // the / command palette is open
      if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIdx((i) => Math.min(slashItems.length - 1, i + 1)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIdx((i) => Math.max(0, i - 1)); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); runSlash(slashItems[Math.min(slashIdx, slashItems.length - 1)] || slashItems[0]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setDraft(''); return; }
    }
    // backspace at the very start of an empty-ish input removes the command token
    if (e.key === 'Backspace' && cmdChip && (!draft || taRef.current?.selectionStart === 0)) { e.preventDefault(); removeChip(); return; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  // HOME = a brand-new chat (no messages): the composer sits CENTERED with the greeting; once a turn
  // is sent it docks to the bottom. The composer is one element reused in both layouts.
  const home = messages.length === 0 && !loading;
  // CLAUDE-CODE-STYLE DOCK: the LIVE elicit (last assistant turn, unanswered, settled) attaches to the
  // chat bar — the question + options sit right above the input instead of buried in the transcript.
  const lastMsg = messages.length ? messages[messages.length - 1] : null;
  const activeElicit = (!busy && lastMsg && lastMsg.role === 'assistant' && lastMsg.elicit
    && (lastMsg.elicit.questions || []).length && !lastMsg.elicit.answered && !lastMsg.streaming)
    ? lastMsg : null;
  const composerEl = (
    <div className={`chat__composer${home ? ' chat__composer--home' : ''}`}>
      {activeElicit && (
        <div className="composer" style={{ marginBottom: 10 }}>
          <ElicitCard elicit={activeElicit.elicit} busy={busy} spent={false}
            onChoose={(val) => {
              onElicitAnswered && onElicitAnswered(activeElicit.id, val);
              const el = activeElicit.elicit;
              // a product pick LAUNCHES the deep investigation (scoped to the product) instead of sending
              // the value as a plain chat turn — the original question is carried on el.query.
              if (el && el.kind === 'investigation_product' && onInvestigateProduct) {
                const opt = ((el.questions && el.questions[0] && el.questions[0].options) || [])
                  .find((o) => (o.value ?? o.label) === val);
                onInvestigateProduct({ query: el.query || '', productId: val, productName: (opt && opt.label) || val });
              } else {
                sendFollowUp(val);
              }
            }} />
        </div>
      )}
      {!home && showJump && (
        <button className="btn btn--icon btn--sm btn--ghost" style={{ position: 'absolute', top: -34, left: '50%', transform: 'translateX(-50%)', background: 'var(--over)', border: '1px solid var(--hairline)', borderRadius: '50%', boxShadow: 'var(--shadow-pop)' }}
          onClick={scrollToBottom} title="Scroll to bottom" aria-label="Scroll to bottom">
          <Icon name="arrowDn" size={13} />
        </button>
      )}
      <div className="composer">
        <input ref={fileRef} type="file" multiple style={{ display: 'none' }}
          onChange={(e) => { const fs = Array.from(e.target.files || []); if (fs.length) addFiles(fs); e.target.value = ''; }} />
        <div className="composer__box">
          {files.length > 0 && (
            <div className="row gap2 wrap" style={{ marginBottom: 8 }}>
              {files.map((f) => (
                <FileCard key={f.id} f={f} onRemove={() => setFiles((fs) => fs.filter((x) => x.id !== f.id))} />
              ))}
            </div>
          )}
          <div style={{ position: 'relative' }}>
            {slashItems && <SlashMenu items={slashItems} active={Math.min(slashIdx, slashItems.length - 1)} onPick={runSlash} />}
            <div className="row gap2" style={{ alignItems: 'flex-start' }}>
              {cmdChip && (
                <span className="chip chip--accent" title={cmdChip.hint} style={{ flex: 'none', marginTop: 3 }}>
                  <span>/{cmdChip.cmd}</span>
                  <button type="button" style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', marginLeft: 4 }} onClick={removeChip} aria-label="Remove command">×</button>
                </span>
              )}
              <textarea
                ref={taRef}
                rows={1}
                value={draft}
                placeholder={cmdChip ? (chipText ? 'Press Enter to send, or type to refine…' : 'Ask your question…') : 'Message Vernais…  (type / for commands)'}
                onChange={(e) => { setDraft(e.target.value); setSlashIdx(0); growComposer(e.target); }}
                onKeyDown={onKeyDown}
                aria-label="Message"
              />
            </div>
          </div>
          <div className="composer__bar">
            {/* the "+" holds ALL tools in a dropdown; the SELECTED one shows as a pill at the bottom next
                to it (left). Model picker sits on the right. */}
            <PlusMenu deepResearch={deepResearch} setDeepResearch={setDeepResearch}
              scrape={scrape} setScrape={setScrape} forceLane={forceLane} setForceLane={setForceLane}
              onAttach={() => fileRef.current?.click()} disabled={busy} />
            {forceLane && (
              <ToolChip onClear={() => setForceLane(null)}
                label={forceLane === 'investigation' ? 'Investigation' : forceLane === 'lookup' ? 'Data lookup' : 'Web search'}
                icon={forceLane === 'web' ? 'globe' : forceLane === 'lookup' ? 'chart' : 'target'} />
            )}
            {deepResearch && (
              <ToolChip label="Deep research" onClear={() => setDeepResearch(false)} icon="target" />
            )}
            {scrape && (
              <ToolChip label="AI Web scraping" onClear={() => setScrape(false)} icon="node" />
            )}
            {/* right group: model selector · token meter (between) · send */}
            <span className="grow" />
            <ModelPicker model={model} onChange={onModelChange} disabled={busy} models={models}
              thinking={thinking} effort={effort} onThinkingChange={onThinkingChange} onEffortChange={onEffortChange} />
            <ContextMeter meter={meter} model={model} models={models} />
            {busy ? (
              <IconButton size="sm" variant="danger" onClick={() => onStop?.()} title="Stop generating" aria-label="Stop generating">
                <Icon name="x" size={15} />
              </IconButton>
            ) : (
              <IconButton size="sm" variant="accent" id="send" onClick={submit} disabled={!canSend} title="Send" aria-label="Send message">
                <Icon name="arrowUp" size={15} />
              </IconButton>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
    <main className="chat__main">
      {/* chat's OWN topbar (class is chat-specific so it's decoupled from the global .topbar cut-through
          padding — that padding is for the SHELL topbar to clear the thread rail; this bar is already
          inside .chat__main, right of the rail, so it needs none). */}
      <div className="chat__topbar">
        <div className="row gap2" style={{ alignItems: 'center', minWidth: 0 }}>
          {panelCollapsed && (
            <IconButton size="sm" variant="ghost" onClick={onTogglePanel} title="Show chats" aria-label="Show chats">
              <Icon name="collapse" size={19} />
            </IconButton>
          )}
          <span className="strong chat__topbar-title">{thread?.title || 'New chat'}</span>
        </div>
        <div className="row gap2" style={{ flex: 'none' }}>
          {/* context-rail toggle (theme lives in the global top bar). Highlights when the rail is open. */}
          {onToggleRail && (
            <IconButton size="sm" variant="ghost" className={railCollapsed ? '' : 'chat-rail-on'} onClick={onToggleRail}
              title={railCollapsed ? 'Show context panel' : 'Hide context panel'}
              aria-label={railCollapsed ? 'Show context panel' : 'Hide context panel'} aria-pressed={!railCollapsed}>
              <Icon name="panelRight" size={18} />
            </IconButton>
          )}
        </div>
      </div>

      {home ? (
        <div className="chat__scroll chat__scroll--home chat__hero-scroll">
          <div className="chat__hero">
            <h1 className="chat__hero-h1" suppressHydrationWarning>
              {heroLine(firstName(userName))}
            </h1>
            {composerEl}
            {/* Workspace-overview recommendation cards — click AUTO-SENDS the preset. */}
            <div className="chat__hero-cards" style={{ opacity: (draft.trim() || sent) ? 0 : 1, transition: 'opacity var(--d1)' }} aria-hidden={!!(draft.trim() || sent)}>
              {STARTERS.map((s) => (
                <button key={s.label} type="button"
                  className={`chat__hero-card chat__hero-card--${s.tone}`}
                  tabIndex={draft.trim() ? -1 : 0}
                  onClick={() => {
                    onSend(s.prompt, false, [], null, s.lane || null);
                    setSent(true); setDraft(''); setFiles([]); setCmdChip(null);
                  }}>
                  <span className="chat__hero-card-ico" aria-hidden="true">
                    <Icon name={s.icon} size={16} />
                  </span>
                  <span className="chat__hero-card-title">{s.label}</span>
                  <span className="chat__hero-card-desc">{s.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* the composer renders INSIDE this same scrolling container, as a sticky-bottom sibling of
              .chat__col (see below) — NOT a separate position:absolute box outside it. Two independently
              centered boxes (one measured against .chat__scroll's scrollbar-adjusted width, the other
              against .chat__main's full width) drift apart by the scrollbar's width whenever one is
              present — invisible on a trackpad (macOS overlay scrollbar, ~0px) but a visible few-pixel
              misalignment on a mouse-driven big monitor (classic scrollbar, ~15-17px). Sharing ONE parent
              makes the two boxes provably identical, on every platform/zoom/monitor. */}
          <div className="chat__scroll" ref={scrollRef} onScroll={onScroll} style={{ position: 'relative' }}>
            {loading ? (
              <div className="chat__col row gap2" style={{ color: 'var(--text-3)', padding: '20px 0' }}><span className="tspin" aria-hidden="true" />Loading…</div>
            ) : (
              <div className="chat__col">
            {messages.map((m, mi) => {
              if (m.role !== 'assistant') {
                return (
                  <UserBubble key={m.id} m={m} canEdit={!busy && !!onEditResend}
                    onEdit={(t) => onEditResend && onEditResend(m.id, t)} />
                );
              }
              // INVESTIGATION turn: the SAME <Trace> shell as every other lane (spark logo → live
              // "Investigating…" → "Thought for …" + chevron), but its body embeds the rich, purpose-
              // built RjrTimeline (the deep RJR viz) + evidence via the `children` escape hatch — so the
              // investigation keeps its detailed stage cards while matching the Claude-Code timeline chrome.
              if (m.kind === 'investigation') {
                const secs = (m.stages || []).reduce((mx, s) => Math.max(mx, s.t || 0), 0);
                const invMs = m.thinkMs || secs * 1000;
                const nStages = (m.stages || []).length;
                // Investigation ALWAYS runs stages → follow the ONE LAW: live "Investigating…" the whole
                // stream, then a lane receipt ("Investigated · N stages · Ts") — never a plain "Thought for Ns".
                const invReceipt = nStages ? `Investigated · ${nStages} stage${nStages === 1 ? '' : 's'} · ${fmtDur(invMs)}` : `Investigated · ${fmtDur(invMs)}`;
                return (
                  <div key={m.id} className="msg msg--ai">
                    <Trace live={!!m.streaming} ms={invMs} startedAt={m.startedAt} liveLabel="Investigating…"
                      settledTitle={invReceipt} tag="Investigation">
                      {m.reasoning ? <div className="faint" style={{ fontSize: 'var(--t-xs)', fontStyle: 'italic', marginBottom: 8, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.reasoning}</div> : null}
                      <RjrTimeline stages={m.stages || []} live={!!m.streaming} />
                      {!m.streaming && m.result ? <RjrDetails result={m.result} /> : null}
                    </Trace>
                    {m.result && m.result.route !== 'chat' && m.result.answer ? (
                      <AnswerWithCharts text={m.result.answer} result={m.result} theme={theme} />
                    ) : (m.text ? (
                      // FALLBACK — the investigation's rich cited answer isn't available (a contended/cut-off
                      // run whose result didn't relay, a chat-routed result, or an empty synthesis). Show the
                      // agent's OWN woven answer so an investigation turn is NEVER left with stages and no
                      // answer. (When result.answer IS present we show the rich view above, not this.)
                      <div className="msg__answer">
                        <ChatMarkdown text={m.text} theme={theme} streaming={m.streaming} citations={m.citations} />
                        {m.streaming ? <span className="type-caret" aria-hidden="true" /> : null}
                      </div>
                    ) : null)}
                    {m.error ? <div style={{ color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>⚠️ {m.error}</div> : null}
                    {!m.streaming && (m.result?.answer || m.text) ? (
                      <MessageActions copyText={m.result?.answer || m.text} sources={null}
                        onRegenerate={onRegenerate ? () => onRegenerate(m.id) : null}
                        feedback={feedback[m.id]} onFeedback={(v) => onFeedback && onFeedback(m.id, v)}
                        onGenerateInitiative={onGenerateInitiative && m.result && m.result.route !== 'chat' && m.result.answer ? () => onGenerateInitiative(m.id, m.result, m.productId) : null} />
                    ) : null}
                  </div>
                );
              }
              // plain chat / lookup / web / deep / code / agent / scrape turn — ONE <Trace> timeline built
              // from the live stream by buildSteps(m): router decision → interleaved reasoning ↔ tool steps
              // in EXACT stream order (m.flow), falling back to m.lookupSteps + trailing reasoning. Each
              // step renders as a premium <StepRow> (rail · name · tool · badges · ms · typed OutBox).
              const steps = buildSteps(m);
              const hasSteps = m.lookupSteps && m.lookupSteps.length > 0;
              // lane detection scans BOTH lookupSteps and the flow's step payloads (a code/web turn may
              // carry its tools only in m.flow) — drives the live label + the settled lane tag.
              const kindsOf = (pred) => (m.lookupSteps || []).some((s) => typeof s.kind === 'string' && pred(s.kind))
                || (Array.isArray(m.flow) && m.flow.some((x) => x && x.kind === 'step' && x.step && typeof x.step.kind === 'string' && pred(x.step.kind)));
              const isDeepTurn = kindsOf((k) => k.startsWith('deep'));
              const isWebTurn = isDeepTurn || kindsOf((k) => k.startsWith('web'));
              // CODE turn: prefer the router's explicit is_code flag (sent on the `start` event → m.isCodeTurn),
              // so the label is right from the FIRST token; fall back to inferring from code_* step kinds.
              const isCodeTurn = !!m.isCodeTurn || kindsOf((k) => k.startsWith('code_'));
              const isScrape = kindsOf((k) => k.startsWith('scrape'));
              // ── THE ONE LAW (Codex-grade): a turn that does tool work is LIVE for the WHOLE stream and
              // settles at the EXACT frame streaming ends — a past-tense header can NEVER coexist with running
              // work. `willRunTools` is a MONOTONIC latch (never clears mid-turn): seeded at `start` for a code
              // turn (m.willRunTools / m.isCodeTurn), latched on the first tool step (m.ranTools), and derived
              // from the persisted, only-growing step/flow. So prose arriving before the first tool step (the
              // old "Reasoned across N while still running" bug) can no longer settle a tool turn early.
              const flowStepN = Array.isArray(m.flow) ? m.flow.filter((x) => x && x.kind === 'step').length : 0;
              const anyStep = hasSteps || flowStepN > 0;   // FLOW-AWARE: a code turn carries steps in m.flow
              const willRunTools = !!m.willRunTools || !!m.isCodeTurn || !!m.ranTools || isWebTurn || isDeepTurn
                || isScrape || anyStep || steps.some((s) => s.kind !== 'reason' && s.kind !== 'route');
              // A turn is LIVE until its FINAL ANSWER begins. Per the single-LLM loop (§0al) `content` is
              // TERMINAL — the answer only streams AFTER every tool round completes — so the frame `m.text`
              // first appears is the exact frame the tool/thinking phase is over, and the trace must settle
              // (stop the running spinner, collapse to its receipt) even on a tool turn. The ONLY case the
              // answer must NOT settle it is EARLY prose on a tool turn that has NOT run a tool yet (the old
              // "Reasoned across N while still running" bug): a seeded tool turn (willRunTools) with no tool
              // step yet keeps LIVE until its first step. Once any tool step exists, the answer settles it.
              const answerBegan = !!m.text && (anyStep || !willRunTools);
              const traceLive = !!m.streaming && !answerBegan;
              // LIVE header: while a tool row is actively running, prefer its present-tense verb + short target
              // ("Reading server.py…", "Grepping traceLive…") — the honest current phase; else the lane constant.
              const runningTail = traceLive ? [...steps].reverse().find((s) => s.kind !== 'reason' && s.kind !== 'route') : null;
              const laneLabel = isCodeTurn ? 'Analyzing the codebase…' : isDeepTurn ? 'Researching…'
                : isWebTurn ? 'Searching the web…' : isScrape ? 'Scraping the web…' : (anyStep || hasSteps) ? 'Looking it up…' : 'Thinking…';
              const liveLabel = livePhaseLabel(runningTail) || laneLabel;
              const tag = (anyStep || hasSteps) ? (isCodeTurn ? 'Code analysis' : isDeepTurn ? 'Deep research'
                : isWebTurn ? 'Web search' : isScrape ? 'Web scrape' : 'Data lookup') : '';
              // SETTLED header = a receipt: past-tense lane label · a count (steps, or web sources), by lane.
              // Count TOOL operations only — a `reason`/`route` narration row is thinking, not a "step", so
              // "Explored the codebase · 13 steps" reflects the 13 real reads/greps/lists, not 20-with-prose.
              const rawN = steps.filter((s) => s.kind !== 'reason' && s.kind !== 'route').length;
              const srcN = steps.reduce((a, s) => a + ((s.kind === 'web_sources' && Array.isArray(s.sources)) ? s.sources.length : 0), 0);
              const settledTitle = !traceLive ? laneReceipt({ isCodeTurn, isDeepTurn, isWebTurn, isScrape, hasSteps: (anyStep || hasSteps), n: rawN, srcN, ms: m.thinkMs }) : null;
              const settledLabel = isCodeTurn ? 'Explored the codebase' : isDeepTurn ? 'Researched'
                : isWebTurn ? 'Searched the web' : null;
              // a trace shows when there are steps/reasoning to show OR we're mid-think with no answer yet.
              const hasTrace = steps.length > 0 || (m.streaming && !m.text) || (m.widgets && m.widgets.length > 0);
              return (
                <div key={m.id} className="msg msg--ai">
                  {hasTrace ? (
                    <Trace steps={steps} live={traceLive} ms={m.thinkMs} startedAt={m.startedAt} stepCount={rawN}
                      liveLabel={liveLabel} settledLabel={settledLabel} settledTitle={settledTitle} tag={tag} keepOpen={!!m.elicit} />
                  ) : null}
                  {m.text ? (
                    <div className="msg__answer">
                      <ChatMarkdown text={m.text} theme={theme} streaming={m.streaming} citations={m.citations} />
                      {m.streaming ? <span className="type-caret" aria-hidden="true" /> : null}
                    </div>
                  ) : null}
                  {m.tokPerSec ? (
                    <div className="mono faint" style={{ fontSize: 'var(--t-2xs)', marginTop: 4 }} title="Generation speed (≈ tokens per second)">
                      <span aria-hidden="true" />
                      {m.tokPerSec} tok/s
                    </div>
                  ) : null}
                  {m.widgets && m.widgets.length ? (
                    <div className="col gap2" style={{ marginTop: 8 }}>
                      {m.widgets.map((w) => (
                        // composite key (message id + widget id): two threads can hold widgets with the
                        // SAME deterministic content-hash id, so keying on w.id alone let React reuse one
                        // thread's iframe DOM for another's on a thread switch → the "messed up" widget.
                        <WidgetFrame key={`${m.id}:${w.id}`} widget={w} theme={theme} onPrompt={sendFollowUp} />
                      ))}
                    </div>
                  ) : null}
                  {/* north-star metric from an in-loop deep_investigate — a compact card under the answer */}
                  {m.trackingMetric ? <TrackingMetricCard metric={m.trackingMetric} /> : null}
                  {/* the LIVE (last, unanswered) elicit is docked ABOVE the composer (Claude-Code style);
                      an ANSWERED one is recorded by the user's reply message, so it's not echoed here. Only
                      an ABANDONED question (a non-last turn that was never answered) shows inline as history. */}
                  {m.elicit && (m.elicit.questions || []).length && mi !== messages.length - 1 && !m.elicit.answered ? (
                    <div style={{ marginTop: 8 }}><ElicitCard elicit={m.elicit} busy={busy} spent onChoose={() => {}} /></div>
                  ) : null}
                  {!m.streaming && m.text ? (
                    <MessageActions copyText={m.text} sources={turnSources(m)}
                      onToggleSources={(srcs) => toggleSources(m.id, srcs)} sourcesActive={srcPanel?.id === m.id}
                      onRegenerate={onRegenerate ? () => onRegenerate(m.id) : null}
                      feedback={feedback[m.id]} onFeedback={(v) => onFeedback && onFeedback(m.id, v)} />
                  ) : null}
                  {!m.streaming && m.text && m.modelUsed && m.modelUsed.used && m.modelUsed.used !== m.modelUsed.selected ? (
                    <FallbackNote info={m.modelUsed} />
                  ) : null}
                </div>
              );
            })}
              </div>
            )}
            {/* sticky-bottom, INSIDE .chat__scroll — a true sibling of .chat__col, sharing its exact
                (scrollbar-adjusted) content width. See the note above .chat__scroll for why. */}
            {composerEl}
          </div>
        </>
      )}
      {srcPanel ? <SourcesPanel key={srcPanel.id} sources={srcPanel.sources} onClose={() => setSrcPanel(null)} /> : null}
    </main>
    {/* Persistent context rail — a flex sibling of chat__main inside the `.chat` root (ChatWorkspace).
        Collapse is driven by the `.chat.rail-collapsed .split__rail` rule; asking prefills the composer. */}
    {onToggleRail ? (
      <ContextRail
        thread={thread}
        onNavigate={onNavigate}
        onAsk={(q) => { setDraft(q); requestAnimationFrame(() => taRef.current?.focus()); }} />
    ) : null}
    </>
  );
}
