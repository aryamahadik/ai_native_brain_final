'use client';

import { Icon } from '@/components/atmos-ui';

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

// Sprite icon per lane where the meaning maps cleanly onto the shared atmos-ui sprite set.
const KIND_SPRITE = {
  thought: 'spark',
  web: 'globe',
  records: 'db',
  check: 'check',
  atmos: 'target',
};

function RouteIcon({ kind, status }) {
  if (status === 'running') return <span className="tspin" style={{ width: 13, height: 13 }} aria-hidden="true" />;
  const spriteId = KIND_SPRITE[kind] || 'dots';
  return (
    <span className="tstep__dot" style={{ position: 'static' }}>
      <Icon name={spriteId} size={14} />
    </span>
  );
}

function ConnectBanner({ prompts, onSkip, isPaused }) {
  if (!prompts || prompts.length === 0) return null;
  return (
    <div className="ro ro-filters" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      <div>
        <div className="tstep__name">{isPaused ? 'Investigation paused — integrations required' : 'Some integrations not connected'}</div>
        <div className="tstep__detail">Connect to search these, or skip to continue with available data.</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {prompts.map((p, i) => (
            <span key={i} className="tcode">{p.name}{p.reason && <span className="tstep__tool" style={{ marginLeft: 4 }}>{p.reason}</span>}</span>
          ))}
        </div>
      </div>
      {onSkip && <button type="button" className="cite" onClick={onSkip}>Skip &amp; continue</button>}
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
    <div className="trace__body" data-tracebody>
      <ConnectBanner prompts={connectPrompts} onSkip={onSkipConnects} isPaused={isPaused} />

      {!hasAnything ? (
        <div className="tstep tstep--run tstep--reason" data-step>
          <div className="tstep__rail"><span className="tstep__dot"><RouteIcon kind="thought" status="running" /></span></div>
          <div className="tstep__body"><div className="tstep__top"><span className="tstep__name">Thinking…</span></div></div>
        </div>
      ) : (
        <>
          {cotText && (
            <div className="tstep tstep--reason" data-step>
              <div className="tstep__rail">
                <span className="tstep__dot"><RouteIcon kind="thought" status={cotStreaming ? 'running' : 'done'} /></span>
                {routeInfo && <span className="tstep__line" />}
              </div>
              <div className="tstep__body">
                <div className="tstep__top"><span className="tstep__name">Chain of thought</span></div>
                {lines.length > 0 && (
                  <div className="tstep__detail">
                    {lines.map((l, i) => <p key={i} style={{ margin: '2px 0' }}>{l}</p>)}
                  </div>
                )}
              </div>
            </div>
          )}

          {routeInfo && (() => {
            const meta = ROUTE_META[routeInfo.route] || { label: routeInfo.route, kind: 'thought', tagKind: 'muted' };
            return (
              <div className="tstep tstep--done" data-step>
                <div className="tstep__rail"><span className="tstep__dot"><RouteIcon kind={meta.kind} status="done" /></span></div>
                <div className="tstep__body">
                  <div className="tstep__top">
                    <span className="tstep__name">Route — {meta.label}</span>
                    {(routeInfo.tools || []).map((t) => (
                      <span key={t} className="tbadge tbadge--muted">{TOOL_LABEL[t] || t}</span>
                    ))}
                    {(routeInfo.tools || []).length === 0 && <span className="tbadge tbadge--muted">no tools</span>}
                  </div>
                  {(routeInfo.integrations || []).length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      {routeInfo.integrations.map((s) => <span key={s} className="tcode">{s}</span>)}
                    </div>
                  )}
                  {routeInfo.reason && <div className="tstep__detail">{routeInfo.reason}</div>}
                </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}
