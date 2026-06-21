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
  if (pct >= 67) return 'high';
  if (pct >= 34) return 'mid';
  return 'low';
}

export default function InitiativeView({ block, onChange }) {
  const refId = block.ref_id || '';
  const [picking, setPicking] = useState(!refId);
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
    if (onChange) onChange(block.id, { ref_id: it.id, label: it.label });
    setPicking(false);
  };

  // ── PICKER ──
  if (picking) {
    const filtered = (items || []).filter((it) => it.label.toLowerCase().includes(q.toLowerCase()));
    return (
      <div className="piv-pick" ref={pickRef}>
        <div className="piv-pick-hd"><span className="piv-pick-ic">🎯</span> Map an initiative</div>
        <input className="piv-pick-search" autoFocus placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="piv-pick-list">
          {items === null ? <div className="piv-pick-empty">Loading…</div>
            : filtered.length === 0 ? <div className="piv-pick-empty">No initiatives yet. Create one from a completed investigation.</div>
              : filtered.map((it) => (
                <button type="button" key={it.id} className="piv-pick-opt" onClick={() => choose(it)}>
                  <span className="piv-pick-ic">🎯</span>
                  <span className="piv-pick-main">
                    <span className="piv-pick-label">{it.label}</span>
                    {it.sub ? <span className="piv-pick-sub">{it.sub}{it.signals ? ` · ${fmt(it.signals)} signals` : ''}</span> : null}
                  </span>
                </button>
              ))}
        </div>
      </div>
    );
  }

  // ── LOADING / ERROR / GONE ──
  if (state === 'loading' && !data) return <div className="piv piv-skel"><div className="piv-skel-row" /><div className="piv-skel-row" /><div className="piv-skel-row short" /></div>;
  if (state === 'gone') {
    return (
      <div className="piv piv-missing">
        <span className="piv-missing-ic">🎯</span>
        <div className="piv-missing-main">
          <div className="piv-missing-t">{block.label || 'This initiative'} is no longer available</div>
          <div className="piv-missing-s">It may have been deleted.</div>
        </div>
        {onChange ? <button type="button" className="piv-missing-btn" onClick={() => setPicking(true)}>Pick another</button> : null}
      </div>
    );
  }
  if (state === 'error' && !data) {
    return (
      <div className="piv piv-missing">
        <span className="piv-missing-ic">⚠️</span>
        <div className="piv-missing-main">
          <div className="piv-missing-t">Couldn’t load {block.label || 'this initiative'}</div>
          <div className="piv-missing-s">The server may be starting up.</div>
        </div>
        <button type="button" className="piv-missing-btn" onClick={load}>Retry</button>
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

  return (
    <div className="piv">
      {/* header */}
      <div className="piv-head">
        <span className="piv-head-ic">🎯</span>
        <div className="piv-head-main">
          <div className="piv-head-name">{data.name}</div>
          <div className="piv-head-badges">
            {data.stage ? <span className={`piv-badge piv-stage piv-stage--${data.stage}`}>{STAGE_LABEL[data.stage] || data.stage}</span> : null}
            {data.category ? <span className="piv-badge">{CAT_LABEL[data.category] || data.category}</span> : null}
            {data.impact ? <span className={`piv-badge piv-impact piv-impact--${data.impact}`}>{data.impact} impact</span> : null}
          </div>
        </div>
        {onChange ? <button type="button" className="piv-change" title="Map a different initiative" onClick={() => setPicking(true)}>Change</button> : null}
      </div>

      {/* key metrics */}
      <div className="piv-metrics">
        <div className="piv-metric">
          <div className="piv-metric-n">{fmt(data.signals_total)}</div>
          <div className="piv-metric-l">Signals</div>
        </div>
        <div className="piv-metric">
          <div className="piv-metric-n">{fmt(ev.total)}</div>
          <div className="piv-metric-l">Events</div>
        </div>
        <div className="piv-metric">
          <div className="piv-metric-n">{fmt((data.integrations || []).length || byInteg.length)}</div>
          <div className="piv-metric-l">Integrations</div>
        </div>
        <div className="piv-metric piv-metric--conf">
          <div className={`piv-metric-n piv-conf--${tone}`}>{pct}%</div>
          <div className="piv-metric-l">Confidence</div>
          <div className="piv-confbar"><span className={`piv-confbar-fill piv-conf--${tone}`} style={{ width: `${pct}%` }} /></div>
        </div>
      </div>

      {/* problem statement — who / what / when / impact (the stored schema) */}
      {hasProblem ? (
        <div className="piv-problem">
          {[['Who', ps.who], ['What', ps.what], ['When', ps.when], ['Impact', ps.impact]]
            .filter(([, v]) => v).map(([k, v]) => <p key={k}><b>{k}</b> {v}</p>)}
        </div>
      ) : null}

      {/* signals by integration — the core "counts by category" */}
      {byInteg.length ? (
        <div className="piv-sect">
          <div className="piv-sect-t">Signals by integration</div>
          <div className="piv-bars">
            {byInteg.map((m) => {
              const total = m.total || 0;
              const ok = m.success || 0, bad = m.failure || 0;
              return (
                <div className="piv-bar-row" key={m.integration}>
                  <span className="piv-bar-name"><span className="piv-dot" style={{ background: dotColor(m.integration) }} />{m.integration}</span>
                  <span className="piv-bar-track">
                    <span className="piv-bar-fill" style={{ width: `${(total / maxInteg) * 100}%`, background: dotColor(m.integration) }} />
                  </span>
                  <span className="piv-bar-val">
                    {fmt(total)}
                    {(ok || bad) ? <span className="piv-bar-split">{ok ? <span className="piv-ok">{fmt(ok)}✓</span> : null}{bad ? <span className="piv-bad">{fmt(bad)}✗</span> : null}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* outcome breakdown — only when there's a real success/failure split */}
      {showOutcome ? (
        <div className="piv-sect">
          <div className="piv-sect-t">Events by outcome</div>
          <div className="piv-outcome">
            <div className="piv-outcome-bar">
              {ev.succeeded ? <span className="piv-seg piv-seg--ok" style={{ width: `${(ev.succeeded / ev.total) * 100}%` }} title={`Succeeded ${fmt(ev.succeeded)}`} /> : null}
              {ev.failed ? <span className="piv-seg piv-seg--bad" style={{ width: `${(ev.failed / ev.total) * 100}%` }} title={`Failed ${fmt(ev.failed)}`} /> : null}
              {neutral ? <span className="piv-seg piv-seg--neu" style={{ width: `${(neutral / ev.total) * 100}%` }} title={`Other ${fmt(neutral)}`} /> : null}
            </div>
            <div className="piv-outcome-legend">
              {ev.succeeded ? <span><i className="piv-leg piv-seg--ok" />Succeeded {fmt(ev.succeeded)}</span> : null}
              {ev.failed ? <span><i className="piv-leg piv-seg--bad" />Failed {fmt(ev.failed)}</span> : null}
              {neutral ? <span><i className="piv-leg piv-seg--neu" />Other {fmt(neutral)}</span> : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* themes / clusters */}
      {clusters.length ? (
        <div className="piv-sect">
          <div className="piv-sect-t">Themes <span className="piv-sect-n">{clusters.length}</span></div>
          <div className="piv-clusters">
            {clusters.map((c, i) => (
              <div className="piv-cluster" key={i}>
                <span className="piv-cluster-count">{fmt(c.count)}</span>
                <span className="piv-cluster-main">
                  <span className="piv-cluster-title">{c.title}</span>
                  {(c.source_mix || []).length ? (
                    <span className="piv-cluster-mix">
                      {(c.source_mix || []).slice(0, 6).map((s) => (
                        <span className="piv-chip" key={s.integration}><span className="piv-dot" style={{ background: dotColor(s.integration) }} />{s.integration} {fmt(s.total)}</span>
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
        <div className="piv-hyp"><span className="piv-hyp-ic">🧠</span><span className="piv-hyp-t">{data.primary_hypothesis}</span></div>
      ) : null}

      <div className="piv-foot">
        Live counts from the Initiatives engine · no raw signals stored on this page
        {tc && (tc.i || tc.e) ? <span className="piv-foot-tc"> · internal {fmt(tc.i)} · events {fmt(tc.e)}</span> : null}
      </div>
    </div>
  );
}
