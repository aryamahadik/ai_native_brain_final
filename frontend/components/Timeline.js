'use client';

import './Timeline.css';

const ROUTE_META = {
  chit_chat: { label: 'Chit-chat', kind: 'thought', tagKind: 'muted' },
  integration_lookup: { label: 'Integration data lookup', kind: 'records', tagKind: 'active' },
  atmos_investigation: { label: 'Atmos investigation', kind: 'atmos', tagKind: 'active' },
  web_search: { label: 'Web search', kind: 'web', tagKind: 'active' },
};
const TOOL_LABEL = {
  integration_lookup: 'integration lookup',
  atmos_investigation: 'KG investigation',
  web_search: 'web search',
};

// Sprite icon per lane where the meaning matches a sprite id; the KG/atmos mark
// has no clean sprite equivalent, so it keeps a refined bespoke orbit glyph.
const KIND_SPRITE = {
  thought: 'i-spark',
  web: 'i-globe',
  records: 'i-db',
  check: 'i-check',
};

function Icon({ kind, status }) {
  const cls = `tl-icon tl-icon--${kind} tl-icon--${status || 'idle'}`;
  if (status === 'running') return <span className="tl-icon tl-spinner" />;

  if (kind === 'atmos') {
    return (
      <span className={cls}>
        <svg viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <circle cx="6" cy="6" r="1.6" fill="currentColor" />
          <ellipse cx="6" cy="6" rx="4.6" ry="2.1" stroke="currentColor" strokeWidth="0.9" opacity="0.75" transform="rotate(60 6 6)" />
          <ellipse cx="6" cy="6" rx="4.6" ry="2.1" stroke="currentColor" strokeWidth="0.9" opacity="0.5" transform="rotate(-60 6 6)" />
        </svg>
      </span>
    );
  }

  const spriteId = KIND_SPRITE[kind];
  if (!spriteId) return <span className="tl-icon tl-dot" />;
  return (
    <span className={cls}>
      <svg className="ic" aria-hidden="true"><use href={`#${spriteId}`} /></svg>
    </span>
  );
}

function ConnectBanner({ prompts, onSkip, isPaused }) {
  if (!prompts || prompts.length === 0) return null;
  return (
    <div className={`tl-connect${isPaused ? ' tl-connect--paused' : ''}`}>
      <div className="tl-connect-body">
        <div className="tl-connect-title">{isPaused ? 'Investigation paused — integrations required' : 'Some integrations not connected'}</div>
        <div className="tl-connect-sub">Connect to search these, or skip to continue with available data.</div>
        <div className="tl-connect-chips">
          {prompts.map((p, i) => (
            <span key={i} className="tl-connect-chip">{p.name}{p.reason && <span className="tl-connect-chip-reason">{p.reason}</span>}</span>
          ))}
        </div>
      </div>
      {onSkip && <button className="tl-connect-skip" onClick={onSkip}>Skip &amp; continue</button>}
    </div>
  );
}

// Strip the trailing "ROUTE: …" decision line — it's surfaced as its own row.
function cleanCot(text) {
  return (text || '').replace(/\n?ROUTE:[^\n]*$/i, '').trimEnd();
}

export default function Timeline({ cotText = '', cotStreaming = false, routeInfo = null, connectPrompts = [], onSkipConnects = null, isPaused = false }) {
  const cot = cleanCot(cotText);
  const lines = cot.split('\n').map((l) => l.trim()).filter(Boolean);
  const hasAnything = cotText || routeInfo;

  return (
    <div className="tl-container">
      <ConnectBanner prompts={connectPrompts} onSkip={onSkipConnects} isPaused={isPaused} />

      {!hasAnything ? (
        <div className="tl-row tl-row--running">
          <div className="tl-gutter"><Icon kind="thought" status="running" /></div>
          <div className="tl-body"><div className="tl-header"><span className="tl-label">Thinking…</span></div></div>
        </div>
      ) : (
        <>
          {cotText && (
            <div className={`tl-row tl-row--${cotStreaming ? 'running' : 'done'}`}>
              <div className="tl-gutter">
                <Icon kind="thought" status={cotStreaming ? 'running' : 'done'} />
                {routeInfo && <span className="tl-line" />}
              </div>
              <div className="tl-body">
                <div className="tl-header"><span className="tl-label">Chain of thought</span></div>
                {lines.length > 0 && (
                  <div className="tl-cot-body">
                    {lines.map((l, i) => <p key={i} className="tl-cot-para">{l}</p>)}
                  </div>
                )}
              </div>
            </div>
          )}

          {routeInfo && (() => {
            const meta = ROUTE_META[routeInfo.route] || { label: routeInfo.route, kind: 'thought', tagKind: 'muted' };
            return (
              <div className="tl-row tl-row--done">
                <div className="tl-gutter"><Icon kind={meta.kind} status="done" /></div>
                <div className="tl-body">
                  <div className="tl-header">
                    <span className="tl-label">Route — {meta.label}</span>
                    {(routeInfo.tools || []).map((t) => (
                      <span key={t} className={`tl-tag tl-tag--${meta.tagKind}`}>{TOOL_LABEL[t] || t}</span>
                    ))}
                    {(routeInfo.tools || []).length === 0 && <span className="tl-tag tl-tag--muted">no tools</span>}
                  </div>
                  {(routeInfo.integrations || []).length > 0 && (
                    <div className="tl-int-row">
                      {routeInfo.integrations.map((s) => <span key={s} className="tl-int-chip">{s}</span>)}
                    </div>
                  )}
                  {routeInfo.reason && <div className="tl-sublabel">{routeInfo.reason}</div>}
                </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}
