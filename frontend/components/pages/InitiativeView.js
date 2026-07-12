'use client';

/*
  InitiativeView — a read-only LIVE dashboard of one initiative, mapped into a Page block. It fetches a
  SCALE-SAFE summary (/api/initiatives/{id}/summary) that carries ONLY aggregated counts-by-category +
  short text — never raw signal records — so a page rendering an initiative backed by millions of signals
  can never crash. Stored on the block as { type:'initiative_view', ref_id, label }.

  When ref_id is empty (inserted via the slash menu) it shows a SCOPED initiative picker, exactly like
  EmbedBlock. Once linked, it renders: header + confidence + key metrics · problem statement · signals by
  integration (the core "counts by category") · outcome breakdown · themes/clusters · primary hypothesis.
*/

import { useState, useEffect, useRef, useCallback } from 'react';
import { listInitiatives, getInitiativeSummary } from '@/lib/initiativesApi';
import { Icon, Chip } from '@/components/atmos-ui';

const STAGE_LABEL = {
  discovered: 'Discovered', measured: 'Measured', validated: 'Validated',
  decided: 'Decided', acting: 'Acting', launched: 'Launched',
};
const CAT_LABEL = {
  quick_fix: 'Quick fix', cost_saving: 'Cost saving', quality: 'Quality',
  growth: 'Growth', compliance: 'Compliance',
};
const fmt = (n) => (Number(n) || 0).toLocaleString();

// deterministic, dependency-free color per integration slug (stable hue)
function hueOf(s) {
  let h = 0;
  for (let i = 0; i < (s || '').length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}
const dotColor = (s) => `hsl(${hueOf(s)} 62% 52%)`;

function confTone(pct) {
  if (pct >= 67) return 'var(--success)';
  if (pct >= 34) return 'var(--warn)';
  return 'var(--danger)';
}

export default function InitiativeView({ block, onChange, locked = false }) {
  const refId = block.ref_id || '';
  const [picking, setPicking] = useState(!refId && !locked);
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);     // the summary
  const [state, setState] = useState('idle'); // idle | loading | error | gone
  const pickRef = useRef(null);

  // load the picker list
  useEffect(() => {
    if (!picking) return undefined;
    setItems(null);
    let alive = true;
    listInitiatives()
      .then((r) => { if (alive) setItems((r.items || []).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative', sub: STAGE_LABEL[i.stage] || i.stage || '', signals: i.signals }))); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [picking]);

  // close the picker on outside click (only if already linked)
  useEffect(() => {
    if (!picking) return undefined;
    const h = (e) => { if (pickRef.current && !pickRef.current.contains(e.target) && refId) setPicking(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, [picking, refId]);

  // fetch the live summary for the linked initiative
  const load = useCallback(() => {
    if (!refId) return undefined;
    let alive = true;
    setState('loading');
    getInitiativeSummary(refId)
      .then((s) => { if (alive) { setData(s); setState('idle'); } })
      .catch((e) => { if (alive) { setState(e?.status === 404 || /not found/i.test(e?.message || '') ? 'gone' : 'error'); } });
    return () => { alive = false; };
  }, [refId]);
  useEffect(() => load(), [load]);

  const choose = (it) => {
    if (!locked && onChange) onChange(block.id, { ref_id: it.id, label: it.label });
    setPicking(false);
  };

  if (!refId && locked) return <div className="card card--fill faint" style={{ margin: '6px 0', padding: 12 }}>No initiative mapped.</div>;

  // ── PICKER ──
  if (picking) {
    const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
    return (
      <div className="card card--fill" style={{ margin: '6px 0', padding: 10 }} ref={pickRef}>
        <div className="row gap2 strong" style={{ padding: '2px 4px 8px', fontSize: 'var(--t-sm)' }}><span>🎯</span> Map an initiative</div>
        <input className="input" style={{ width: '100%', marginBottom: 8 }} autoFocus placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="col gap1" style={{ maxHeight: 240, overflowY: 'auto' }}>
          {items === null ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>Loading…</div>
            : filtered.length === 0 ? <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '6px 4px' }}>No initiatives yet. Create one from a completed investigation.</div>
              : filtered.map((it) => (
                <button type="button" key={it.id} className="menu__item" onClick={() => choose(it)}>
                  <span>🎯</span>
                  <span className="col" style={{ minWidth: 0 }}>
                    <span className="menu__item-t" style={{ fontWeight: 500 }}>{it.label}</span>
                    {it.sub ? <span className="menu__item-sub" style={{ fontFamily: 'var(--font)' }}>{it.sub}{it.signals ? ` · ${fmt(it.signals)} signals` : ''}</span> : null}
                  </span>
                </button>
              ))}
        </div>
      </div>
    );
  }

  // ── LOADING / ERROR / GONE ──
  if (state === 'loading' && !data) {
    return (
      <div className="card card--fill" style={{ margin: '6px 0', padding: 16 }}>
        <div className="col gap2">
          <div style={{ height: 14, width: '40%', borderRadius: 4, background: 'var(--fill-2)' }} />
          <div style={{ height: 40, borderRadius: 4, background: 'var(--fill-2)' }} />
          <div style={{ height: 14, width: '70%', borderRadius: 4, background: 'var(--fill-2)' }} />
        </div>
      </div>
    );
  }
  if (state === 'gone') {
    return (
      <div className="card card--fill row gap2" style={{ margin: '6px 0', padding: 14 }}>
        <span style={{ fontSize: 18 }}>🎯</span>
        <div className="grow">
          <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>{block.label || 'This initiative'} is no longer available</div>
          <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>It may have been deleted.</div>
        </div>
        {onChange && !locked ? <button type="button" className="chip" style={{ cursor: 'pointer' }} onClick={() => setPicking(true)}>Pick another</button> : null}
      </div>
    );
  }
  if (state === 'error' && !data) {
    return (
      <div className="card card--fill row gap2" style={{ margin: '6px 0', padding: 14 }}>
        <span style={{ fontSize: 18 }}>⚠️</span>
        <div className="grow">
          <div className="strong" style={{ fontSize: 'var(--t-sm)' }}>Couldn't load {block.label || 'this initiative'}</div>
          <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>The server may be starting up.</div>
        </div>
        <button type="button" className="chip" style={{ cursor: 'pointer' }} onClick={load}>Retry</button>
      </div>
    );
  }
  if (!data) return null;

  const ev = data.events || {};
  const neutral = Math.max(0, (ev.total || 0) - (ev.succeeded || 0) - (ev.failed || 0));
  const byInteg = data.by_integration || [];
  const maxInteg = Math.max(1, ...byInteg.map((m) => m.total || 0));
  const clusters = data.clusters || [];
  const pct = data.confidence_pct || 0;
  const tone = confTone(pct);
  const tc = data.tc || {};
  const ps = data.problem || {};
  const hasProblem = ps.who || ps.what || ps.when || ps.impact;
  // only show the outcome breakdown when there's a real success/failure split — an all-"Other" bar is noise
  const showOutcome = (ev.succeeded || 0) > 0 || (ev.failed || 0) > 0;
  const evTotal = Math.max(1, ev.total || 0);

  return (
    <div className="card card--fill" style={{ margin: '10px 0', padding: 16 }}>
      {/* header */}
      <div className="row gap2" style={{ marginBottom: 14 }}>
        <span style={{ fontSize: 22 }}>🎯</span>
        <div className="grow">
          <div className="strong" style={{ fontSize: 'var(--t-lg)' }}>{data.name}</div>
          <div className="row gap1 wrap" style={{ marginTop: 4 }}>
            {data.stage ? <span className="chip chip--mono">{STAGE_LABEL[data.stage] || data.stage}</span> : null}
            {data.category ? <span className="chip chip--mono">{CAT_LABEL[data.category] || data.category}</span> : null}
            {data.impact ? <span className="chip chip--mono">{data.impact} impact</span> : null}
          </div>
        </div>
        {onChange && !locked ? <button type="button" className="chip" style={{ cursor: 'pointer', flex: 'none' }} title="Map a different initiative" onClick={() => setPicking(true)}>Change</button> : null}
      </div>

      {/* key metrics */}
      <div className="row gap3 wrap" style={{ marginBottom: 14 }}>
        <div className="col" style={{ minWidth: 90 }}>
          <div className="mono strong" style={{ fontSize: 'var(--t-xl)' }}>{fmt(data.signals_total)}</div>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.06em' }}>Signals</div>
        </div>
        <div className="col" style={{ minWidth: 90 }}>
          <div className="mono strong" style={{ fontSize: 'var(--t-xl)' }}>{fmt(ev.total)}</div>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.06em' }}>Events</div>
        </div>
        <div className="col" style={{ minWidth: 90 }}>
          <div className="mono strong" style={{ fontSize: 'var(--t-xl)' }}>{fmt((data.integrations || []).length || byInteg.length)}</div>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.06em' }}>Integrations</div>
        </div>
        <div className="col" style={{ minWidth: 90 }}>
          <div className="mono strong" style={{ fontSize: 'var(--t-xl)', color: tone }}>{pct}%</div>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.06em' }}>Confidence</div>
          <div style={{ height: 3, width: 60, borderRadius: 2, background: 'var(--fill-2)', marginTop: 4, overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: tone }} />
          </div>
        </div>
      </div>

      {/* problem statement — who / what / when / impact (the stored schema) */}
      {hasProblem ? (
        <div className="col gap1" style={{ marginBottom: 14, fontSize: 'var(--t-sm)', color: 'var(--text-2)' }}>
          {[['Who', ps.who], ['What', ps.what], ['When', ps.when], ['Impact', ps.impact]]
            .filter(([, v]) => v).map(([k, v]) => <p key={k} style={{ margin: 0 }}><b style={{ color: 'var(--text)' }}>{k}</b> {v}</p>)}
        </div>
      ) : null}

      {/* signals by integration — the core "counts by category" */}
      {byInteg.length ? (
        <div style={{ marginBottom: 14 }}>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 8 }}>Signals by integration</div>
          <div className="col gap2">
            {byInteg.map((m) => {
              const total = m.total || 0;
              const ok = m.success || 0, bad = m.failure || 0;
              return (
                <div className="row gap2" key={m.integration}>
                  <span className="row gap1" style={{ width: 100, flex: 'none', fontSize: 'var(--t-xs)' }}><span className="dot" style={{ background: dotColor(m.integration) }} />{m.integration}</span>
                  <span className="grow" style={{ height: 6, borderRadius: 3, background: 'var(--fill-2)', overflow: 'hidden' }}>
                    <span style={{ display: 'block', height: '100%', width: `${Math.round((total / maxInteg) * 100)}%`, background: dotColor(m.integration) }} />
                  </span>
                  <span className="mono faint" style={{ fontSize: 'var(--t-xs)', flex: 'none', minWidth: 60, textAlign: 'right' }}>
                    {fmt(total)}
                    {(ok || bad) ? <span style={{ marginLeft: 6 }}>{ok ? <span style={{ color: 'var(--success)' }}>{fmt(ok)}✓</span> : null}{bad ? <span style={{ color: 'var(--danger)', marginLeft: 4 }}>{fmt(bad)}✗</span> : null}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* outcome breakdown — only when there's a real success/failure split */}
      {showOutcome ? (
        <div style={{ marginBottom: 14 }}>
          <div className="faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 8 }}>Events by outcome</div>
          <div>
            <div className="row" style={{ height: 8, borderRadius: 4, overflow: 'hidden' }}>
              {ev.succeeded ? <span style={{ display: 'block', height: '100%', width: `${Math.round((ev.succeeded / evTotal) * 100)}%`, background: 'var(--success)' }} title={`Succeeded ${fmt(ev.succeeded)}`} /> : null}
              {ev.failed ? <span style={{ display: 'block', height: '100%', width: `${Math.round((ev.failed / evTotal) * 100)}%`, background: 'var(--danger)' }} title={`Failed ${fmt(ev.failed)}`} /> : null}
              {neutral ? <span style={{ display: 'block', height: '100%', width: `${Math.round((neutral / evTotal) * 100)}%`, background: 'var(--fill-2)' }} title={`Other ${fmt(neutral)}`} /> : null}
            </div>
            <div className="row gap3" style={{ marginTop: 6, fontSize: 'var(--t-xs)' }}>
              {ev.succeeded ? <span className="row gap1"><i className="dot" style={{ background: 'var(--success)' }} />Succeeded {fmt(ev.succeeded)}</span> : null}
              {ev.failed ? <span className="row gap1"><i className="dot" style={{ background: 'var(--danger)' }} />Failed {fmt(ev.failed)}</span> : null}
              {neutral ? <span className="row gap1"><i className="dot" style={{ background: 'var(--text-3)' }} />Other {fmt(neutral)}</span> : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* themes / clusters */}
      {clusters.length ? (
        <div style={{ marginBottom: 14 }}>
          <div className="row gap2 faint" style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 8 }}>Themes <span className="mono">{clusters.length}</span></div>
          <div className="col gap2">
            {clusters.map((c, i) => (
              <div className="row gap2" key={i}>
                <span className="mono faint" style={{ fontSize: 'var(--t-xs)', flex: 'none', width: 32, textAlign: 'right' }}>{fmt(c.count)}</span>
                <span className="col grow" style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 'var(--t-sm)' }}>{c.title}</span>
                  {(c.source_mix || []).length ? (
                    <span className="row gap2 wrap" style={{ marginTop: 3 }}>
                      {(c.source_mix || []).slice(0, 6).map((s) => (
                        <span className="faint row gap1" style={{ fontSize: 9 }} key={s.integration}><span className="dot" style={{ background: dotColor(s.integration) }} />{s.integration} {fmt(s.total)}</span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* primary hypothesis */}
      {data.primary_hypothesis ? (
        <div className="callout"><span className="callout__i">🧠</span><span>{data.primary_hypothesis}</span></div>
      ) : null}

      <div className="faint mono" style={{ fontSize: 9, marginTop: 12 }}>
        Live counts from the Initiatives engine · no raw signals stored on this page
        {tc && (tc.i || tc.e) ? <span> · internal {fmt(tc.i)} · events {fmt(tc.e)}</span> : null}
      </div>
    </div>
  );
}
