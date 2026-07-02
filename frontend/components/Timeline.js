'use client';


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
  if (status === 'running') return <span  />;

  if (kind === 'atmos') {
    return (
      <span >
        <></>
      </span>
    );
  }

  const spriteId = KIND_SPRITE[kind];
  if (!spriteId) return <span  />;
  return (
    <span >
      <></>
    </span>
  );
}

function ConnectBanner({ prompts, onSkip, isPaused }) {
  if (!prompts || prompts.length === 0) return null;
  return (
    <div >
      <div >
        <div >{isPaused ? 'Investigation paused — integrations required' : 'Some integrations not connected'}</div>
        <div >Connect to search these, or skip to continue with available data.</div>
        <div >
          {prompts.map((p, i) => (
            <span key={i} >{p.name}{p.reason && <span >{p.reason}</span>}</span>
          ))}
        </div>
      </div>
      {onSkip && <button  onClick={onSkip}>Skip &amp; continue</button>}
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
    <div >
      <ConnectBanner prompts={connectPrompts} onSkip={onSkipConnects} isPaused={isPaused} />

      {!hasAnything ? (
        <div >
          <div ><Icon kind="thought" status="running" /></div>
          <div ><div ><span >Thinking…</span></div></div>
        </div>
      ) : (
        <>
          {cotText && (
            <div >
              <div >
                <Icon kind="thought" status={cotStreaming ? 'running' : 'done'} />
                {routeInfo && <span  />}
              </div>
              <div >
                <div ><span >Chain of thought</span></div>
                {lines.length > 0 && (
                  <div >
                    {lines.map((l, i) => <p key={i} >{l}</p>)}
                  </div>
                )}
              </div>
            </div>
          )}

          {routeInfo && (() => {
            const meta = ROUTE_META[routeInfo.route] || { label: routeInfo.route, kind: 'thought', tagKind: 'muted' };
            return (
              <div >
                <div ><Icon kind={meta.kind} status="done" /></div>
                <div >
                  <div >
                    <span >Route — {meta.label}</span>
                    {(routeInfo.tools || []).map((t) => (
                      <span key={t} >{TOOL_LABEL[t] || t}</span>
                    ))}
                    {(routeInfo.tools || []).length === 0 && <span >no tools</span>}
                  </div>
                  {(routeInfo.integrations || []).length > 0 && (
                    <div >
                      {routeInfo.integrations.map((s) => <span key={s} >{s}</span>)}
                    </div>
                  )}
                  {routeInfo.reason && <div >{routeInfo.reason}</div>}
                </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}
