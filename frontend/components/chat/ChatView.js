'use client';

import { useRef, useEffect, useState, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_MODELS, EFFORT_LEVELS } from '@/lib/chatModels';
import ChatMarkdown from './ChatMarkdown';
import ContextMeter from './ContextMeter';
import { fmtTokens } from '@/lib/chatMeta';
import { extractFile, fileKind, shortFileName } from '@/lib/chatFiles';
import { RjrTimeline, RjrDetails } from '@/components/Investigation';
import { VizPanel } from '@/components/InvestigationViz';
// atmos-ui — re-skin presentation onto the shared design system (Path A: data/logic UNCHANGED,
// only markup + which components render). The whole view is scoped under `.atmos-ui` (see the root
// <div> in ChatWorkspace), and discrete presentational surfaces (avatar, file badges, icon buttons,
// primary CTA, empty-state, eyebrows, mono instruments) compose from atmos-ui.
import { IconButton, Icon, BrandLogo } from '@/components/atmos-ui';
import { getCatalog } from '@/lib/integrationsApi';

function fmtThought(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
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
  const url = src || (domain ? favicon(domain) : null);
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
      style={{ position: 'fixed', top: topOffset, right: 0, bottom: 0, zIndex: 80, background: 'var(--ground)' }}>
      <div className="rail-top">
        <span className="row gap2">
          <span className="eyebrow">Sources</span>
          <span className="chip chip--mono">{sources.length}</span>
        </span>
        <IconButton size="sm" variant="ghost" onClick={close} aria-label="Close sources" title="Close">
          <Icon name="x" size={15} />
        </IconButton>
      </div>
      <div className="col gap2" style={{ padding: '10px 14px 24px', overflowY: 'auto' }}>
        {sources.map((s, i) => (
          <a key={`${s.url || s.domain}-${i}`} href={s.url} target="_blank" rel="noopener noreferrer" className="tres"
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

// One web_search step: the query + the source cards it surfaced (favicon · title · domain · snippet),
// each clickable to verify — the "what query ran / what was seen" half of the Claude-style timeline.
// One web search = its own BOX/card (Claude-style): the query header on top, then its source rows
// listed compactly (favicon · title · domain on ONE line, no snippet) so many fit at a glance.
function WebSources({ s, running }) {
  const sources = s.sources || [];
  return (
    <div className="ro ro-results">
      <div className="ro__h">
        {running ? <span className="tspin" aria-hidden="true" /> : <Icon name="search" size={12} />}
        <span>{s.query || s.title}</span>
        {sources.length ? <span className="chip chip--mono" style={{ marginLeft: 'auto' }}>{sources.length}</span> : null}
      </div>
      {s.error ? <div className="ro-err__m">Couldn’t search: {s.error}</div> : null}
      {sources.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {sources.map((src, i) => (
            <li key={`${src.url || 'src'}-${i}`}>
              <a href={src.url} target="_blank" rel="noopener noreferrer" className="ro-result">
                <Favicon src={src.favicon} domain={src.domain} />
                <span className="ro-result__t">{src.title || src.domain}</span>
                <span className="ro-result__u">{src.domain}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// One read_page step: the site whose full page was actually READ (favicon + page title).
function WebRead({ s }) {
  return (
    <a href={s.url} target="_blank" rel="noopener noreferrer" className="row gap2" style={{ alignItems: 'center' }}>
      <Favicon src={s.favicon} domain={s.domain} />
      <span className="col">
        <span className="tstep__name">Read {s.domain || 'page'}</span>
        {s.detail ? <span className="tstep__sub">{s.detail}</span> : null}
      </span>
    </a>
  );
}

// The deep-research PLAN — the sub-question angles the parallel agents will each chase.
function DeepPlan({ s }) {
  const subs = s.subquestions || [];
  return (
    <ol className="ro ro-plan">
      {subs.map((q, i) => (
        <li key={i}><span className="mono faint" style={{ marginRight: 6 }}>{i + 1}</span><span>{q}</span></li>
      ))}
    </ol>
  );
}

// The OPERATION TIMELINE — a compact, live "how it's executing" list (data lookup: scope → plan →
// execute; web search: query → sources → read; deep research: plan → N parallel agents → findings),
// like the investigation timeline but lightweight. The last step pulses while live.
// minimal grey line-icons for a timeline step — picked by the step's kind, else its title. Replaces
// the dot+rail so the timeline reads as clean Claude-style icon rows (no stacked vertical lines).
function stepIconKey(s) {
  const k = s.kind || '';
  if (k === 'web_query' || k === 'web_sources') return 'search';
  if (k === 'web_read') return 'file';
  if (k === 'deep_plan') return 'layers';
  if (k === 'deep_finding') return 'star';
  if (k === 'deep_round') return 'search';   // a new gap-filling research wave
  if (k === 'deep_reflect') return 'check';  // lead review (sufficiency / gap detection)
  if (k === 'web_factcheck') return 'check';
  // CODEBASE-ANALYSIS steps (Claude-Code-style): show search / file / folder / terminal / graph icons
  if (k === 'code_clone') return 'upload';       // cloning an external GitHub repo
  if (k === 'code_search' || k === 'code_find') return 'search';
  if (k === 'code_semantic') return 'star';      // meaning-based (embedding) code search
  if (k === 'code_trace') return 'share';        // call graph (definitions / callers / callees)
  if (k === 'code_read') return 'file';
  if (k === 'code_list') return 'layers';
  if (k === 'code_outline') return 'grid';
  if (k === 'code_bash') return 'db';
  const t = (s.title || '').toLowerCase();
  if (/read|reading|page|source/.test(t)) return 'file';
  if (/graph|connect|loading|knowledge/.test(t)) return 'share';
  if (/scop|scan|select|filter|funnel/.test(t)) return 'filter';
  if (/count|break|retriev|tally|total/.test(t)) return 'chart';
  if (/search|plan|tool|look|integration|composed/.test(t)) return 'search';
  return 'dots';
}
function StepIcon({ s, running }) {
  if (running) return <span className="tspin" />;
  return <Icon name={stepIconKey(s)} size={13} />;
}

// a small colored dot per file extension — the IDE/Claude-Code touch (premium, theme-consistent)
const _FILE_DOT = { js: '#f0db4f', mjs: '#f0db4f', cjs: '#f0db4f', jsx: '#61dafb', ts: '#3178c6',
  tsx: '#3178c6', py: '#3776ab', css: '#2965f1', scss: '#c69', json: '#9aa', md: '#9aa', go: '#00add8',
  rb: '#cc342d', java: '#e76f00', rs: '#dea584', html: '#e34c26', sh: '#89e051', sql: '#dad' };
function fileDot(path) {
  const ext = String(path || '').split('.').pop().toLowerCase();
  return _FILE_DOT[ext] || 'var(--text-3)';
}

// Premium code-step body (Claude-Code style): an action verb, the TARGET (query/file/command) as a
// themed chip with a file-type dot, and a RESULT badge (matches · files · lines · callers). Tells the
// user exactly what's being searched / read / run.
function CodeBody({ s }) {
  const k = s.kind || '';
  let action = s.title || 'Working', target = '', badge = s.detail || '', mono = false, dot = null;
  if (k === 'code_search') {
    action = 'Grep'; target = s.query || '';            // Claude Code's tool name (ripgrep), not "Searched"
    badge = s.matches != null
      ? `${s.matches} match${s.matches === 1 ? '' : 'es'}${s.match_files ? ` · ${s.match_files} file${s.match_files === 1 ? '' : 's'}` : ''}${s.capped ? ' · capped' : ''}`
      : (s.detail || '');
  } else if (k === 'code_find') { action = 'Glob'; target = s.pattern || ''; }
  else if (k === 'code_read') {
    action = 'Read'; target = s.path || ''; dot = fileDot(s.path);
    badge = s.total_lines ? `lines ${s.start_line}–${s.end_line} of ${s.total_lines}` : (s.detail || '');
  } else if (k === 'code_outline') { action = 'Outlined'; target = s.path || ''; dot = fileDot(s.path); }
  else if (k === 'code_list') { action = 'Listed'; target = s.path || '/'; }
  else if (k === 'code_bash') { action = 'Ran command'; target = s.command || ''; mono = true; badge = ''; }
  else if (k === 'code_clone') { action = 'Cloned repo'; target = s.url || ''; }
  else if (k === 'code_trace') { action = 'Traced calls'; target = s.symbol || ''; }
  // the actual hit LINES a grep returned (file:line: text) — shown inline so the user sees WHAT matched,
  // not just a count. Same for a semantic search's top chunk (code_semantic carries `top` + `hits`).
  const hits = Array.isArray(s.hits) ? s.hits.slice(0, 6) : null;
  return (
    <>
      <span className="tstep__name">{action}</span>
      {(target || badge) ? (
        <div className="row gap2 wrap" style={{ marginTop: 2 }}>
          {target ? (
            <code className="tcode" title={target}>
              {dot ? <i style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: dot, marginRight: 5 }} aria-hidden="true" /> : null}
              {mono ? '$ ' : ''}{target}
            </code>
          ) : null}
          {badge ? <span className="tstep__sub">{badge}</span> : null}
        </div>
      ) : null}
      {hits && hits.length ? (
        <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
          {hits.map((h, i) => (
            <li key={i} className="row gap2" style={{ fontSize: 'var(--t-2xs)' }}>
              <span className="mono faint">{h.file}:{h.line}</span>
              <span className="mono">{h.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function LookupTimeline({ steps, live }) {
  return (
    <ol className="trace__body" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {steps.map((s, i) => {
        const running = live && i === steps.length - 1;
        const isWebSearch = s.kind === 'web_sources' || s.kind === 'web_query';
        // a web SEARCH (query + its sources) renders as its OWN BOX/card — no step icon/title row
        if (isWebSearch) {
          return <li key={s.title || `${s.kind}-${i}`} style={{ marginBottom: 10 }}><WebSources s={s} running={running} /></li>;
        }
        const isWebRead = s.kind === 'web_read';
        const isDeepPlan = s.kind === 'deep_plan';
        const isCode = typeof s.kind === 'string' && s.kind.startsWith('code_') && s.kind !== 'code_semantic';
        return (
          <li key={`${s.kind}-${i}`} className={`tstep tstep--${running ? 'run' : 'done'}`}>
            <span className="tstep__rail"><span className="tstep__dot"><StepIcon s={s} running={running} /></span></span>
            <div className="tstep__body">
              {isWebRead ? (
                <WebRead s={s} />
              ) : isCode ? (
                <CodeBody s={s} />
              ) : (
                <>
                  <span className="tstep__name">{s.title}</span>
                  {isDeepPlan ? <DeepPlan s={s} />
                    : s.detail ? <div className="tstep__detail">{inlineBold(s.detail)}</div> : null}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// TURN FLOW (the "alive" Claude-Code timeline for EVERY lane except investigation): renders the model's
// reasoning INTERLEAVED with the tool steps in the exact order they streamed — think → search → think →
// read → think → answer. A 'think' segment is muted reasoning; a 'step' renders per its kind: web search
// → source card, web read → WebRead, code_* → the premium CodeBody (file/command/term chips), deep → its
// plan, anything else → title + detail. This is what makes the whole pipeline feel alive (vs. all
// reasoning lumped after a static list).
function TurnFlow({ flow, live }) {
  return (
    <ol className="trace__body" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {flow.map((it, i) => {
        const running = live && i === flow.length - 1;
        if (it.kind === 'think') {
          const t = (it.text || '').trim();
          return t ? <li key={`t${i}`} className="tstep tstep--reason" style={{ display: 'block', padding: '4px 0 4px 31px', fontStyle: 'italic', color: 'var(--text-2)', fontSize: 'var(--t-xs)' }}>{t}</li> : null;
        }
        const s = it.step || {};
        const k = s.kind || '';
        if (k === 'web_sources' || k === 'web_query') {   // a web search renders as its own source card
          return <li key={`s${i}`} style={{ marginBottom: 10 }}><WebSources s={s} running={running} /></li>;
        }
        const isWebRead = k === 'web_read';
        const isDeepPlan = k === 'deep_plan';
        const isCode = k.startsWith('code_') && k !== 'code_semantic';   // code_semantic renders as a clean search row
        return (
          <li key={`s${i}`} className={`tstep tstep--${running ? 'run' : 'done'}`}>
            <span className="tstep__rail"><span className="tstep__dot"><StepIcon s={s} running={running} /></span></span>
            <div className="tstep__body">
              {isWebRead ? <WebRead s={s} />
                : isCode ? <CodeBody s={s} />
                : (<>
                    <span className="tstep__name">{s.title}</span>
                    {isDeepPlan ? <DeepPlan s={s} />
                      : s.detail ? <div className="tstep__detail">{inlineBold(s.detail)}</div> : null}
                  </>)}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Minimal Claude-style thinking block: shimmering "Thinking…" while the model reasons
// (expanded, live), then auto-collapses to "Thought for …" with a chevron. Used for BOTH the
// plain-chat reasoning (`text`) AND the investigation timeline (`children`) so the thinking
// UI + animation are identical everywhere in the chat.
function ThinkingBlock({ text, children, active, ms, bodyClass = '', liveText = 'Thinking…', doneText = 'Thought for', tag = '', keepOpen = false }) {
  const [open, setOpen] = useState(active || keepOpen);
  const wasActive = useRef(active);
  const bodyRef = useRef(null);
  useEffect(() => {
    // collapse once thinking finishes — UNLESS keepOpen (a turn whose only output IS its thinking,
    // e.g. the investigation product-picker / scrape config wizard: we want the reasoning to STAY
    // visible above the docked prompt instead of flashing and collapsing).
    if (!keepOpen && wasActive.current && !active) setOpen(false);
    wasActive.current = active;
  }, [active, keepOpen]);
  // while live, keep the (capped, scrollable) timeline box pinned to its latest step — runs on every
  // render so the box auto-follows as steps/sources stream in (Claude/GPT-style).
  useEffect(() => {
    if (open && active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  });
  // children may be an array of conditional nodes that are all null (the initial "Thinking…" state,
  // before any route-thought / timeline / reasoning) — treat that as no body so it renders just the
  // live label, not an empty bordered box.
  const rawBody = children ?? text;
  const body = Array.isArray(rawBody) ? (rawBody.some(Boolean) ? rawBody : null) : rawBody;
  return (
    <div className="trace">
      <button type="button" className="trace__head" onClick={() => setOpen((o) => !o)}>
        <span className="trace__logo"><Icon name="spark" size={15} /></span>
        <span className="trace__title">
          {active ? liveText : `${doneText} ${fmtThought(ms)}`}
          {!active && tag ? <span className="chip chip--mono" style={{ marginLeft: 8 }}>{tag}</span> : null}
        </span>
        {active ? <span className="thinking"><i /><i /><i /></span> : null}
        <Icon name="chevDown" size={14} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform var(--d1)' }} />
      </button>
      {open && body ? <div ref={bodyRef} className={bodyClass}>{body}</div> : null}
    </div>
  );
}

// A nested, collapsible TOOL disclosure shown INSIDE the master ThinkingBlock (Claude-style) — e.g.
// "Web search" / "Data lookup" / "Deep research" with its operation timeline tucked inside it. So the
// thinking reads: router decision → [tool ▸ timeline] → the model's reasoning over the results.
function ToolDisclosure({ label, liveLabel, active, count, children }) {
  const [open, setOpen] = useState(active);
  const wasActive = useRef(active);
  const bodyRef = useRef(null);
  useEffect(() => {
    if (wasActive.current && !active) setOpen(false);   // collapse the tool box once it finishes
    wasActive.current = active;
  }, [active]);
  useEffect(() => {
    if (open && active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  });
  return (
    <div className="trace" style={{ margin: '6px 0' }}>
      <button type="button" className="trace__head" onClick={() => setOpen((o) => !o)}>
        <span className="trace__logo"><Icon name="layers" size={14} /></span>
        <span className="trace__title">{active ? (liveLabel || label) : label}</span>
        {!active && count ? <span className="chip chip--mono">{count} source{count === 1 ? '' : 's'}</span> : null}
        <Icon name="chevDown" size={13} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform var(--d1)' }} />
      </button>
      {open && children ? <div ref={bodyRef}>{children}</div> : null}
    </div>
  );
}

// Model selector for the chat bar — each model shows its CONTEXT WINDOW so the user can switch by
// need (e.g. MiniMax M3 · 1M for a huge context). `models` = server meta with per-model context.
function ModelPicker({ model, onChange, disabled, models, thinking = null, effort = null, onThinkingChange, onEffortChange }) {
  const [open, setOpen] = useState(false);
  const [fly, setFly] = useState(null);             // open right-flyout submenu: 'effort' | 'models' | null
  const [flyLeft, setFlyLeft] = useState(false);    // flip the flyout to the LEFT if it would overflow
  const [flyShift, setFlyShift] = useState(0);      // pull the flyout UP if it would clip the bottom
  const ref = useRef(null);
  const flyRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) { setOpen(false); setFly(null); } };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  // open the flyout to the RIGHT by default; flip it LEFT only if the right side would clip the viewport
  useEffect(() => {
    if (!fly || !flyRef.current) { setFlyLeft(false); setFlyShift(0); return; }
    const r = flyRef.current.getBoundingClientRect();
    setFlyLeft(r.right > window.innerWidth - 8);
    const over = r.bottom - (window.innerHeight - 8);
    setFlyShift(over > 0 ? -Math.ceil(over) : 0);
  }, [fly]);
  const ctxOf = (id) => (models || []).find((x) => x.id === id)?.context;
  const cur = CHAT_MODELS.find((m) => m.id === model) || CHAT_MODELS[0];
  const primaryModels = CHAT_MODELS.filter((m) => m.primary);
  const moreModels = CHAT_MODELS.filter((m) => !m.primary);
  // THINKING capability for the selected model (from server meta) → which controls to show + the
  // EFFECTIVE state (the user's choice, or the model's default when un-set/null).
  const caps = (models || []).find((x) => x.id === model)?.thinking
    || { can_off: false, levels: [], always_on: true, default_on: true, default_level: null };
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
    return (
      <button
        key={m.id}
        type="button"
        role="option"
        aria-selected={m.id === model}
        className={`menu__item${m.id === model ? ' menu__item--on' : ''}`}
        onClick={() => { onChange(m.id); setOpen(false); setFly(null); }}
      >
        <span className="menu__item-t">
          <span className="strong">{m.label}</span>
          {m.desc ? <span className="faint" style={{ display: 'block', fontSize: 'var(--t-2xs)' }}>{m.desc}</span> : null}
        </span>
        {c ? <span className="menu__item-sub">{fmtTokens(c)} ctx</span> : null}
        {m.id === model && <Icon name="check" size={14} />}
      </button>
    );
  };
  return (
    <div className="composer__model" ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => { if (!disabled) { setFly(null); setOpen((o) => !o); } }} disabled={disabled} title="Switch model">
        <span aria-hidden="true" />
        <span>{cur.label}</span>
        {/* show the model's THINKING state here (level / on / off / always) — dynamic per model. */}
        <span className="chip chip--mono">{chipLabel}</span>
        <Icon name="chevDown" size={12} />
      </button>
      {open && (
        <div className="menu" role="listbox" style={{ position: 'absolute', bottom: '100%', right: 0, marginBottom: 6, minWidth: 260, zIndex: 40 }}>
          {/* primary models (GPT-OSS · GLM) shown up top */}
          {primaryModels.map(renderModelItem)}
          <div className="menu__sep" />

          {/* THINKING — dynamic per the SELECTED model's real capability (from server meta):
               · graded levels (gpt-oss/gemini) → an Effort flyout (+ on/off toggle if the model allows off)
               · binary (kimi/glm/minimax)      → a single on/off toggle row
               · always-on (step)               → a static "Always on" row (no control) */}
          {(caps.levels || []).length > 0 ? (
            <div style={{ position: 'relative' }}>
              <button type="button" className="menu__item" aria-haspopup="menu" aria-expanded={fly === 'effort'} onClick={() => setFly((f) => (f === 'effort' ? null : 'effort'))}>
                <span>Thinking effort</span><span className="grow" />
                <span className="mono faint">{caps.can_off && !effOn ? 'Off' : levelLabel(effLevel)}</span>
                <Icon name="chevRight" size={13} />
              </button>
              {fly === 'effort' && (
                <div ref={flyRef} className="menu" role="menu" style={{ position: 'absolute', top: flyShift, [flyLeft ? 'right' : 'left']: '100%', marginLeft: flyLeft ? 0 : 6, marginRight: flyLeft ? 6 : 0, minWidth: 240, zIndex: 41 }}>
                  <div className="faint" style={{ padding: '8px 10px', fontSize: 'var(--t-2xs)' }}>Higher effort means more thorough responses, but takes longer and uses your limits faster.</div>
                  {levelOpts.map((e) => (
                    <button key={e.id} type="button" role="menuitemradio" aria-checked={effOn && effLevel === e.id}
                      className="menu__item" onClick={() => { pickLevel(e.id); setFly(null); setOpen(false); }}>
                      <span className="menu__item-t">
                        {e.label}
                        {e.id === caps.default_level ? <span className="chip chip--mono" style={{ marginLeft: 6 }}>Default</span> : null}
                      </span>
                      {effOn && effLevel === e.id && <Icon name="check" size={13} />}
                    </button>
                  ))}
                  <div className="menu__sep" />
                  {caps.can_off ? (
                    <div className="row between" style={{ padding: '7px 9px' }}>
                      <span className="col">
                        <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Thinking</span>
                        <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>Turn off for faster, direct answers</span>
                      </span>
                      <button type="button" role="switch" aria-checked={effOn} aria-label="Extended thinking"
                        className={`switch${effOn ? ' switch--on' : ''}`} onClick={toggleThinking}>
                        <span className="switch__knob" />
                      </button>
                    </div>
                  ) : (
                    <div className="faint" style={{ padding: '7px 9px', fontSize: 'var(--t-2xs)' }}>This model always reasons — it can’t be turned off.</div>
                  )}
                </div>
              )}
            </div>
          ) : caps.can_off ? (
            <div className="row between" style={{ padding: '7px 9px' }}>
              <span className="col">
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Thinking</span>
                <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{effOn ? 'On — reasons before answering' : 'Off — faster, direct answers'}</span>
              </span>
              <button type="button" role="switch" aria-checked={effOn} aria-label="Extended thinking"
                className={`switch${effOn ? ' switch--on' : ''}`} onClick={toggleThinking}>
                <span className="switch__knob" />
              </button>
            </div>
          ) : (
            <div className="menu__item" aria-disabled="true">
              <span>Thinking</span><span className="grow" /><span className="faint">Always on</span>
            </div>
          )}

          <div className="menu__sep" />

          {/* More models — opens a flyout to the RIGHT with the rest of the models. */}
          <div style={{ position: 'relative' }}>
            <button type="button" className="menu__item" aria-haspopup="menu" aria-expanded={fly === 'models'} onClick={() => setFly((f) => (f === 'models' ? null : 'models'))}>
              <span>More models</span><span className="grow" />
              <Icon name="chevRight" size={13} />
            </button>
            {fly === 'models' && (
              <div ref={flyRef} className="menu" role="menu" style={{ position: 'absolute', top: flyShift, [flyLeft ? 'right' : 'left']: '100%', marginLeft: flyLeft ? 0 : 6, marginRight: flyLeft ? 6 : 0, minWidth: 260, maxHeight: 320, overflowY: 'auto', zIndex: 41 }}>
                {moreModels.map(renderModelItem)}
              </div>
            )}
          </div>
        </div>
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
// chart inline (via VizPanel — handles timeline/flow/graph/impact/hypotheses), and any chart the
// model didn't place inline is appended after, so no diagram is lost. Adaptive to whatever the
// investigation emits.
function AnswerWithCharts({ text, result, theme }) {
  const [selectedId, setSelectedId] = useState(null);
  const used = new Set();
  const chart = (viz, key) => {
    if (!viz) return null;
    used.add(viz.id || viz.type);
    return (
      <div className="card card--fill" style={{ margin: '14px 0', padding: 14 }} key={key}>
        {viz.title ? <div className="eyebrow" style={{ marginBottom: 8 }}>{viz.title}</div> : null}
        <VizPanel viz={viz} selectedId={selectedId} onSelect={setSelectedId} />
        {viz.reason ? <div className="faint" style={{ fontSize: 'var(--t-xs)', marginTop: 8 }}>{viz.reason}</div> : null}
      </div>
    );
  };
  const parts = String(text || '').split(/(\[\[CHART:[^\]]+\]\])/g);
  const body = parts.map((seg, i) => {
    const m = seg.match(/^\[\[CHART:([^\]]+)\]\]$/);
    if (m) return chart(findViz(result, m[1]), `c${i}`);
    return seg.trim() ? <ChatMarkdown key={`t${i}`} text={seg} theme={theme} /> : null;
  });
  const extras = (result?.visualizations || [])
    .filter((v) => !used.has(v.id || v.type))
    .map((v, i) => chart(v, `e${i}`));
  return <div className="msg__answer">{body}{extras}</div>;
}


// Render a STRUCTURED dashboard spec (the model just provides data — KPIs/bars/table — and the frontend
// guarantees a polished, themed result). Far more reliable than asking the model to author HTML.
// The design system re-declared INSIDE the sandboxed widget iframe. The frame runs at an opaque
// "null" origin (sandbox="allow-scripts", no allow-same-origin) so it CANNOT inherit the app's tokens
// or stylesheets — every model-authored dashboard would render unstyled without this. Tokens track the
// Atmosphor palette (one orange accent) and switch on the iframe's data-theme, so widgets look on-brand
// in both light and dark. (Ported from the pre-strip WIDGET_TOKENS_CSS; retuned to Atmosphor.)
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
  --mono:"IBM Plex Mono",ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;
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
    + `function report(){try{var h=Math.min(document.documentElement.scrollHeight,1400);parent.postMessage({__atmosWidget:1,type:'resize',height:h},'*');}catch(e){}}`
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
        setHeight(Math.max(80, Math.min(d.height + 8, 1400)));        // SIZE CAP 1400px
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [onPrompt]);
  return (
    <div className="card card--fill" style={{ padding: 0, overflow: 'hidden', margin: '10px 0' }}>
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
// Starter-prompt chips (Claude-style) — click to prefill the composer with a representative query.
const CHIP_ICON = { investigate: 'target', lookup: 'search', summarize: 'file', web: 'globe' };
const STARTERS = [
  { label: 'Investigate', tag: 'Root cause', icon: 'investigate', desc: 'Trace why a metric moved across the knowledge graph.', prompt: 'Why are checkouts dropping?' },
  { label: 'Look up data', tag: 'Retrieve', icon: 'lookup', desc: 'Pull an exact count or slice from connected tools.', prompt: 'How many open Jira tickets are there?' },
  { label: 'Summarize', tag: 'Synthesize', icon: 'summarize', desc: 'Brief yourself on what changed in your data recently.', prompt: 'Summarize what changed in my data recently.' },
  { label: 'Web search', tag: 'External', icon: 'web', desc: 'Bring live facts from the web into the workspace.', prompt: 'Search the web for ' },
];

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
    <div className="menu" role="listbox"
      style={{ position: 'absolute', bottom: '100%', left: 0, marginBottom: 6, minWidth: 300, zIndex: 40 }}>
      <div className="eyebrow" style={{ padding: '8px 10px 4px' }}>Commands</div>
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

// "+" tools dropdown in the composer (Attach file · lanes · Deep research · AI Web scraping). All tools
// live IN the menu; the SELECTED one renders as a pill at the bottom of the bar (see ToolChip below).
function PlusMenu({ deepResearch, setDeepResearch, scrape, setScrape, forceLane, setForceLane, onAttach, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const Item = ({ icon, label, on, onClick }) => (
    <button type="button" role="menuitem" className={`menu__item${on ? ' menu__item--on' : ''}`} onClick={onClick}>
      <Icon name={icon} size={15} />
      <span className="menu__item-t">{label}</span>
      {on ? <Icon name="check" size={14} /> : null}
    </button>
  );
  // ONE tool at a time: picking a lane clears deep/scrape (and re-clicking the active lane turns it off);
  // turning on deep/scrape clears the forced lane. So at most one of the five is ever active.
  const pickLane = (lane) => { setForceLane((c) => (c === lane ? null : lane)); setDeepResearch(false); setScrape(false); };
  const toggleDeep = () => setDeepResearch((v) => { const nv = !v; if (nv) { setForceLane(null); setScrape(false); } return nv; });
  const toggleScrape = () => setScrape((v) => { const nv = !v; if (nv) { setForceLane(null); setDeepResearch(false); } return nv; });
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <IconButton size="sm" variant="ghost" onClick={() => !disabled && setOpen((o) => !o)} disabled={disabled} aria-label="Add files and tools" title="Add files and tools">
        <Icon name="plus" size={16} />
      </IconButton>
      {open && (
        <div className="menu" role="menu" style={{ position: 'absolute', bottom: '100%', left: 0, marginBottom: 6, minWidth: 220, zIndex: 40 }}>
          <Item label="Attach file" on={false} onClick={() => { onAttach(); setOpen(false); }} icon="upload" />
          <div className="menu__sep" />
          {/* Pick a lane past the auto-router (one at a time). Use when the router mis-picks. */}
          <Item label="Investigation" on={forceLane === 'investigation'} onClick={() => pickLane('investigation')} icon="target" />
          <Item label="Data lookup" on={forceLane === 'lookup'} onClick={() => pickLane('lookup')} icon="chart" />
          <Item label="Web search" on={forceLane === 'web'} onClick={() => pickLane('web')} icon="globe" />
          <div className="menu__sep" />
          <Item label="Deep research" on={deepResearch} onClick={toggleDeep} icon="target" />
          <Item label="AI Web scraping" on={scrape} onClick={toggleScrape} icon="node" />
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

// ── Persistent right-hand CONTEXT rail (ported from atmos-react chat/page.tsx <Rail/>) ─────────────
// Always-visible aside (`.split__rail`) with collapsible sections. CONNECTED SOURCES is wired to REAL
// data (getCatalog() — the workspace's connected integrations), not the reference mock. SUGGESTED
// FOLLOW-UPS reuses the STARTERS prompts and prefills the composer. Collapse hides it via the
// `.chat.rail-collapsed .split__rail` rule (views.css).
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

function ContextRail({ onCollapse, onAsk }) {
  const [sources, setSources] = useState(null);   // real connected integrations, or null while loading
  useEffect(() => {
    let live = true;
    getCatalog()
      .then((c) => {
        if (!live) return;
        const all = (c && c.integrations) || [];
        setSources(all.filter((i) => i.has_credentials || i.status === 'connected'));
      })
      .catch(() => { if (live) setSources([]); });
    return () => { live = false; };
  }, []);
  const list = sources || [];
  return (
    <aside className="split__rail" id="chatrail" aria-label="Context">
      <div className="rail-top">
        <span className="eyebrow">Context</span>
        <IconButton size="sm" variant="ghost" title="Collapse panel" aria-label="Collapse panel" onClick={onCollapse}>
          <Icon name="chevRight" size={15} />
        </IconButton>
      </div>

      <RailSection title="Connected sources" chip={<span className="chip chip--mono">{list.length}</span>}>
        {sources === null ? (
          <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '4px' }}>Loading…</div>
        ) : list.length === 0 ? (
          <div className="faint" style={{ fontSize: 'var(--t-xs)', padding: '4px' }}>No sources connected yet.</div>
        ) : list.map((s) => (
          <div key={s.slug || s.name} className="src-row" title={s.name}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', margin: '0 -4px', borderRadius: 'var(--r-sm)' }}>
            <BrandLogo name={s.slug || s.name} size={18} />
            <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
            <span className="status" style={{ marginLeft: 'auto', fontSize: 9, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span className="dot dot--success" />
              {s.raw_count ? <span className="mono">{s.raw_count}</span> : 'live'}
            </span>
          </div>
        ))}
      </RailSection>

      <RailSection title="Suggested follow-ups">
        {STARTERS.map((s) => (
          <button key={s.label} type="button" className="suggest__card" onClick={() => onAsk(s.prompt)}
            style={{ marginBottom: 8, display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer' }}>
            <span className="row gap2" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)', alignItems: 'center' }}>
              <Icon name="arrowR" size={13} />{s.label}
            </span>
          </button>
        ))}
      </RailSection>
    </aside>
  );
}

export default function ChatView({ thread, loading, busy, model, onModelChange, thinking = null, effort = null, onThinkingChange, onEffortChange, panelCollapsed, onTogglePanel, railCollapsed = false, onToggleRail, onSend, onStop, onRegenerate, onEditResend, feedback = {}, onFeedback, meter, models, theme, onToggleTheme, userName, onElicitAnswered, onInvestigateProduct, onGenerateInitiative }) {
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
    <div className="chat__composer">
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
        <button className="btn btn--icon btn--ghost" style={{ position: 'absolute', top: -44, left: '50%', transform: 'translateX(-50%)', background: 'var(--surface)', boxShadow: 'var(--shadow-1,0 2px 8px rgba(0,0,0,.15))' }}
          onClick={scrollToBottom} title="Scroll to bottom" aria-label="Scroll to bottom">
          <Icon name="arrowDn" size={16} />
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
                placeholder={cmdChip ? (chipText ? 'Press Enter to send, or type to refine…' : 'Ask your question…') : 'Message Atmosphor…  (type / for commands)'}
                onChange={(e) => { setDraft(e.target.value); setSlashIdx(0); }}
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
      {/* when the context rail is collapsed, a reopen affordance floats top-right (views.css .rail-reopen) */}
      {railCollapsed && onToggleRail && (
        <IconButton size="sm" variant="ghost" className="rail-reopen" title="Show context panel" aria-label="Show context panel" onClick={onToggleRail}>
          <Icon name="chevLeft" size={15} />
        </IconButton>
      )}
      <div className="topbar" style={{ position: 'sticky', top: 0, zIndex: 10 }}>
        <div className="row gap2" style={{ alignItems: 'center' }}>
          {panelCollapsed && (
            <IconButton size="sm" variant="ghost" onClick={onTogglePanel} title="Show chats" aria-label="Show chats">
              <Icon name="collapse" size={19} />
            </IconButton>
          )}
          <span className="strong">{thread?.title || 'New chat'}</span>
        </div>
        <div className="row gap2">
          {/* the sidebar collapse button now lives in the chat panel's top bar (Claude-style) */}
          <IconButton size="sm" variant="ghost" onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
          </IconButton>
        </div>
      </div>

      {home ? (
        <div className="chat__scroll" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="chat__col" style={{ width: '100%' }}>
            <div style={{ marginBottom: 18 }}>
              <h1 className="h1" suppressHydrationWarning>
                {greeting}, <span className="strong">{userName || USER_NAME}</span>
              </h1>
            </div>
            {composerEl}
            {/* capability CARDS — a premium, intentional grid (icon tile · label · mono tag · description)
                built from STARTERS. They slide+fade away while typing and animate back when cleared;
                hidden ones are non-interactive. Click prefills the composer. */}
            <div style={{ marginTop: 28, opacity: (draft.trim() || sent) ? 0 : 1, transition: 'opacity var(--d1)' }} aria-hidden={!!(draft.trim() || sent)}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>Start with</div>
              <div className="suggest">
                {STARTERS.map((s, i) => (
                  <button key={s.label} type="button" className="suggest__card" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'left' }}
                    tabIndex={draft.trim() ? -1 : 0}
                    onClick={() => { setDraft(s.prompt); taRef.current?.focus(); }}>
                    <span style={{ flex: 'none', color: 'var(--text-3)' }} aria-hidden="true">
                      <Icon name={CHIP_ICON[s.icon] || 'spark'} size={17} />
                    </span>
                    <span className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                      <span className="row gap2" style={{ alignItems: 'baseline' }}>
                        <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{s.label}</span>
                        <span className="chip chip--mono">{s.tag}</span>
                      </span>
                      <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{s.desc}</span>
                    </span>
                    <Icon name="arrowR" size={16} style={{ flex: 'none', color: 'var(--text-3)' }} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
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
              // INVESTIGATION turn: SAME thinking block as plain chat (shimmer "Thinking…" →
              // "Thought for …" + chevron), with the live step timeline + evidence as its body,
              // then the cited case-file answer below.
              if (m.kind === 'investigation') {
                const secs = (m.stages || []).reduce((mx, s) => Math.max(mx, s.t || 0), 0);
                return (
                  <div key={m.id} className="msg msg--ai">
                    <div className="msg__who"><span className="msg__avatar"><i /></span><span className="msg__name">Atmos</span></div>
                    <ThinkingBlock active={!!m.streaming} ms={m.thinkMs || secs * 1000} bodyClass="cw-think-body--inv">
                      {m.reasoning ? <div className="faint" style={{ fontSize: 'var(--t-xs)', fontStyle: 'italic', marginBottom: 8 }}>{m.reasoning}</div> : null}
                      <RjrTimeline stages={m.stages || []} live={!!m.streaming} />
                      {!m.streaming && m.result ? <RjrDetails result={m.result} /> : null}
                    </ThinkingBlock>
                    {m.result && m.result.route !== 'chat' && m.result.answer ? (
                      <AnswerWithCharts text={m.result.answer} result={m.result} theme={theme} />
                    ) : null}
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
              // plain chat turn — a data lookup shows its OPERATION TIMELINE (scope → plan →
              // execute), a normal model turn shows its reasoning; both use the same collapsible block.
              const hasSteps = m.lookupSteps && m.lookupSteps.length > 0;
              const isDeepTurn = hasSteps && m.lookupSteps.some((s) => typeof s.kind === 'string' && s.kind.startsWith('deep'));
              const isWebTurn = isDeepTurn || (hasSteps && m.lookupSteps.some((s) => typeof s.kind === 'string' && s.kind.startsWith('web')));
              // CODE turn: prefer the router's explicit is_code flag (sent on the `start` event → m.isCodeTurn),
              // so the label is correct from the FIRST token; fall back to inferring from code_* step kinds for
              // old persisted turns saved before the flag existed, or any turn where the flag didn't arrive.
              const isCodeTurn = !!m.isCodeTurn || (hasSteps && m.lookupSteps.some((s) => typeof s.kind === 'string' && s.kind.startsWith('code_')));
              const isWorkTurn = !!m.elicit || hasSteps;
              // CONTENT-SAFE thinking: only count a part that has REAL text, so the box never renders empty.
              const routeTxt = (m.routeThought || '').trim();
              const reasonTxt = (m.reasoning || '').trim();
              const flowHasContent = Array.isArray(m.flow) && m.flow.some((x) => x && (x.kind === 'step' || (x.text && x.text.trim())));
              // Does the flow already carry the model's reasoning as 'think' segments? If so, m.reasoning
              // is ALREADY rendered inside TurnFlow — showing it again below would duplicate it. If the flow
              // has only STEPS (no think), m.reasoning is NOT yet shown → render it (fixes the old drop: a
              // turn with steps-but-no-think segments silently lost the model's reasoning).
              const flowHasThink = Array.isArray(m.flow) && m.flow.some((x) => x && x.kind === 'think' && x.text && x.text.trim());
              // The ROUTER's decision-thought is shown ONLY on a WORK turn (where it's meaningful context
              // BEFORE the tool timeline / deterministic popup). On a PLAIN chat turn the answer model's OWN
              // reasoning is the thinking — showing the router thought there too made it "think twice"
              // (router decision + model reasoning as two paragraphs). So on plain chat we hide it and show
              // just the model's reasoning; if the model didn't reason, there's simply no thinking box.
              const showRouteThought = isWorkTurn && !!routeTxt;
              const hasThinking = showRouteThought || !!reasonTxt || flowHasContent || hasSteps;
              return (
                <div key={m.id} className="msg msg--ai">
                  <div className="msg__who"><span className="msg__avatar"><i /></span><span className="msg__name">Atmos</span></div>
                  {/* ONE thinking block per turn. For a WORK turn its body reads top→bottom: the ROUTER's
                      decision-reasoning → the tool TIMELINE → the model's reasoning over the results. For
                      a deterministic-popup turn (a product-picker / scrape wizard) it's just the router
                      reasoning, kept OPEN (keepOpen) above the docked prompt so it's actually visible. A
                      plain chat turn with thinking OFF still renders NO block. (Investigation has its own
                      block above — untouched.) */}
                  {/* ── THINKING BOX (Claude-Code style, ALL lanes except investigation) ──
                      ONE clean collapsible: header "Thinking…" → "Thought for Xs · <lane>"; body reads
                      top→bottom as an ALIVE interleaved FLOW — router decision → reasoning ↔ tool steps
                      in stream order (TurnFlow). Investigation keeps its own RjrTimeline (untouched). */}
                  {(hasThinking || (m.streaming && !m.text)) ? (
                    <ThinkingBlock active={m.streaming && !m.text} ms={m.thinkMs}
                      bodyClass="cw-think-body--steps"
                      liveText={isCodeTurn ? 'Analyzing the codebase…' : isDeepTurn ? 'Researching…' : isWebTurn ? 'Searching the web…' : hasSteps ? 'Looking it up…' : 'Thinking…'}
                      doneText="Thought for" keepOpen={!!m.elicit}
                      tag={hasSteps ? (isCodeTurn ? 'Code analysis' : isDeepTurn ? 'Deep research' : isWebTurn ? 'Web search' : 'Data lookup') : ''}>
                      {showRouteThought ? <div className="faint" style={{ fontSize: 'var(--t-xs)', fontStyle: 'italic', marginBottom: 8 }}>{m.routeThought}</div> : null}
                      {/* render the interleaved FLOW when it has real content — a PLAIN chat turn has a flow of
                          pure 'think' segments (no tool steps). Fall back to the bare timeline / reasoning. */}
                      {flowHasContent ? (
                        <TurnFlow flow={m.flow} live={m.streaming && !m.text} />
                      ) : hasSteps ? (
                        <LookupTimeline steps={m.lookupSteps} live={m.streaming && !m.text} />
                      ) : null}
                      {/* Show the model's reasoning when the FLOW doesn't already carry it as 'think'
                          segments (flowHasThink=false covers: old persisted turns with no flow, AND a
                          turn whose flow has only tool steps). When flowHasThink=true the reasoning is
                          already inside TurnFlow, so we skip it here to avoid rendering it twice. */}
                      {reasonTxt && !flowHasThink
                        ? <div className="faint" style={{ fontSize: 'var(--t-xs)', fontStyle: 'italic', marginTop: 8 }}>{m.reasoning}</div> : null}
                    </ThinkingBlock>
                  ) : null}
                  {m.text ? (
                    <div className="msg__answer">
                      <ChatMarkdown text={m.text} theme={theme} streaming={m.streaming} citations={m.citations} />
                      {m.streaming ? <span className="thinking" aria-hidden="true"><i /><i /><i /></span> : null}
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
                </div>
              );
            })}
              </div>
            )}
          </div>
          {composerEl}
        </>
      )}
      {srcPanel ? <SourcesPanel key={srcPanel.id} sources={srcPanel.sources} onClose={() => setSrcPanel(null)} /> : null}
    </main>
    {/* Persistent context rail — a flex sibling of chat__main inside the `.chat` root (ChatWorkspace).
        Collapse is driven by the `.chat.rail-collapsed .split__rail` rule; asking prefills the composer. */}
    {onToggleRail ? (
      <ContextRail
        onCollapse={onToggleRail}
        onAsk={(q) => { setDraft(q); requestAnimationFrame(() => taRef.current?.focus()); }} />
    ) : null}
    </>
  );
}
