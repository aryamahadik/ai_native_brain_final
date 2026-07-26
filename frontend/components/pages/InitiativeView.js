'use client';

/*
  InitiativeView — a read-only LIVE dashboard of one initiative, mapped into a Page block. It fetches a
  SCALE-SAFE summary (/api/initiatives/{id}/summary) that carries ONLY aggregated counts-by-category +
  short text — never raw signal records — so a page rendering an initiative backed by millions of signals
  can never crash. Stored on the block as { type:'initiative_view', ref_id, label }.

  EMPTY state  → a "Map an initiative" trigger that opens a minimal FLOATING dropdown (search + recents).
  LINKED       → a tidy dashboard: header + KPI strip · problem · signals by integration · outcome ·
                 themes · primary hypothesis. Every number comes from the same /summary payload.
*/

import { useState, useEffect, useRef, useCallback } from 'react';
import { listInitiatives, getInitiativeSummary } from '@/lib/initiativesApi';
import { Icon } from '@/components/atmos-ui';
import Floating from './Floating';
import './pagePickers.css';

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
  const [pick, setPick] = useState(null);     // DOMRect anchor while the dropdown is open, else null
  const [items, setItems] = useState(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);     // the summary
  const [state, setState] = useState('idle'); // idle | loading | error | gone
  const trigRef = useRef(null);

  // load the picker list whenever the dropdown opens
  useEffect(() => {
    if (!pick) return undefined;
    setItems(null); setQ('');
    let alive = true;
    listInitiatives()
      .then((r) => { if (alive) setItems((r.items || []).slice(0, 40).map((i) => ({ id: i.id, label: i.name || 'Untitled initiative', code: i.human_id || '', sub: STAGE_LABEL[i.stage] || i.stage || '', signals: i.signals }))); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [pick]);

  // outside-click / Escape close (portaled menu matched by class; trigger ref-checked)
  useEffect(() => {
    if (!pick) return undefined;
    const h = (e) => {
      if (e.target.closest && e.target.closest('.pgp-menu')) return;
      if (trigRef.current && trigRef.current.contains(e.target)) return;
      setPick(null);
    };
    const k = (e) => { if (e.key === 'Escape') setPick(null); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [pick]);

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

  const open = (el) => { if (!locked) setPick(pick ? null : (el || trigRef.current).getBoundingClientRect()); };
  const choose = (it) => {
    if (onChange && !locked) onChange(block.id, { ref_id: it.id, label: it.label });
    setPick(null);
  };

  // search the CODE too — 'IN-12' is what a PM types
  const filtered = (items || []).filter((it) => `${it.label} ${it.code || ''}`.toLowerCase().includes(q.toLowerCase()));
  const dropdown = pick ? (
    <Floating anchor={pick} className="menu menu--search pgp-menu" zIndex={260} gap={4} onDismiss={() => setPick(null)}>
      <div className="menu__search">
        <Icon name="target" size={13} />
        <input className="menu__sinput" autoFocus placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu__list">
        {items === null ? <div className="menu__empty">Loading…</div>
          : filtered.length === 0 ? <div className="menu__empty">{q ? `No initiatives match “${q}”.` : 'No initiatives yet. Create one from a completed investigation.'}</div>
            : filtered.map((it) => (
              <button type="button" key={it.id} className="menu__item pgp-item" onClick={() => choose(it)}>
                <span className="pgp-item-emoji">🎯</span>
                <span className="pgp-item-t">
                  {/* code FIRST, then the name — the code is the identifier a PM refers to */}
                  <span className="pgp-item-name">{it.code ? <span className="pgp-item-code">{it.code}</span> : null}{it.label}</span>
                  <span className="pgp-item-sub">{it.sub || 'initiative'}{it.signals ? ` · ${fmt(it.signals)} signals` : ''}</span>
                </span>
              </button>
            ))}
      </div>
    </Floating>
  ) : null;

  // ── EMPTY ──
  if (!refId) {
    if (locked) return <div className="pgp-locked">No initiative mapped.</div>;
    return (
      <>
        <button type="button" ref={trigRef} className="pgp-trigger" onClick={() => open()} title="Map an initiative">
          <span className="pgp-trigger__ico">🎯</span>
          <span className="pgp-trigger__t">
            <span className="pgp-trigger__title">Map an initiative</span>
            <span className="pgp-trigger__hint">Embed a live dashboard of its signals & metrics</span>
          </span>
          <span className="pgp-trigger__cta"><Icon name="plus" size={13} /></span>
        </button>
        {dropdown}
      </>
    );
  }

  const changeBtn = onChange && !locked
    ? <button type="button" ref={trigRef} className="pgd-change" onClick={(e) => open(e.currentTarget)} title="Map a different initiative"><Icon name="refresh" size={13} /> Change</button>
    : null;

  // ── LOADING ──
  if (state === 'loading' && !data) {
    return (
      <>
        <div className="card card--fill pgd">
          <div className="pgd-skel">
            <span style={{ height: 16, width: '46%' }} />
            <span style={{ height: 44 }} />
            <span style={{ height: 12, width: '72%' }} />
            <span style={{ height: 12, width: '60%' }} />
          </div>
        </div>
        {dropdown}
      </>
    );
  }
  // ── GONE ──
  if (state === 'gone') {
    return (
      <>
        <div className="card card--fill pgd">
          <div className="pgd-status">
            <span className="pgd-status__i">🎯</span>
            <div className="pgd-status__main">
              <div className="pgd-status__t">{block.label || 'This initiative'} is no longer available</div>
              <div className="pgd-status__s">It may have been deleted.</div>
            </div>
            {onChange && !locked ? <button type="button" ref={trigRef} className="pgd-change" onClick={(e) => open(e.currentTarget)}>Pick another</button> : null}
          </div>
        </div>
        {dropdown}
      </>
    );
  }
  // ── ERROR ──
  if (state === 'error' && !data) {
    return (
      <div className="card card--fill pgd">
        <div className="pgd-status">
          <span className="pgd-status__i">⚠️</span>
          <div className="pgd-status__main">
            <div className="pgd-status__t">Couldn't load {block.label || 'this initiative'}</div>
            <div className="pgd-status__s">The server may be starting up.</div>
          </div>
          <button type="button" className="pgd-change" onClick={load}><Icon name="refresh" size={13} /> Retry</button>
        </div>
      </div>
    );
  }
  if (!data) return null;

  // ── LINKED DASHBOARD ──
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
  const showOutcome = (ev.succeeded || 0) > 0 || (ev.failed || 0) > 0;
  const evTotal = Math.max(1, ev.total || 0);
  const integCount = (data.integrations || []).length || byInteg.length;

  return (
    <>
      <div className="card card--fill pgd">
        {/* header */}
        <div className="pgd-head">
          <span className="pgd-head__ico">🎯</span>
          <div className="pgd-head__main">
            <div className="pgd-title">{data.name}</div>
            <div className="pgd-chips">
              {data.stage ? <span className="pgd-chip">{STAGE_LABEL[data.stage] || data.stage}</span> : null}
              {data.category ? <span className="pgd-chip">{CAT_LABEL[data.category] || data.category}</span> : null}
              {data.impact ? <span className="pgd-chip">{data.impact} impact</span> : null}
            </div>
          </div>
          {changeBtn}
        </div>

        {/* KPI strip */}
        <div className="pgd-kpis">
          <div className="pgd-kpi">
            <div className="pgd-kpi__n">{fmt(data.signals_total)}</div>
            <div className="pgd-kpi__l">Signals</div>
          </div>
          <div className="pgd-kpi">
            <div className="pgd-kpi__n">{fmt(ev.total)}</div>
            <div className="pgd-kpi__l">Events</div>
          </div>
          <div className="pgd-kpi">
            <div className="pgd-kpi__n">{fmt(integCount)}</div>
            <div className="pgd-kpi__l">Integrations</div>
          </div>
          <div className="pgd-kpi">
            <div className="pgd-kpi__n" style={{ color: tone }}>{pct}%</div>
            <div className="pgd-kpi__l">Confidence</div>
            <div className="pgd-kpi__meter"><span style={{ width: `${pct}%`, background: tone }} /></div>
          </div>
        </div>

        {/* problem statement */}
        {hasProblem ? (
          <div className="pgd-sec">
            <div className="pgd-sec__h">Problem statement</div>
            <div className="pgd-prob">
              {[['Who', ps.who], ['What', ps.what], ['When', ps.when], ['Impact', ps.impact]]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <div className="pgd-prob__k">{k}</div>
                    <div className="pgd-prob__v">{v}</div>
                  </div>
                ))}
            </div>
          </div>
        ) : null}

        {/* signals by integration */}
        {byInteg.length ? (
          <div className="pgd-sec">
            <div className="pgd-sec__h">Signals by integration</div>
            <div className="pgd-bars">
              {byInteg.map((m) => {
                const total = m.total || 0;
                const ok = m.success || 0, bad = m.failure || 0;
                return (
                  <div className="pgd-bar-row" key={m.integration}>
                    <span className="pgd-bar-lab"><i className="pgd-dot" style={{ background: dotColor(m.integration) }} /><span>{m.integration}</span></span>
                    <span className="pgd-bar-track"><span style={{ width: `${Math.round((total / maxInteg) * 100)}%`, background: dotColor(m.integration) }} /></span>
                    <span className="pgd-bar-val">
                      {fmt(total)}
                      {ok ? <span style={{ color: 'var(--success)', marginLeft: 6 }}>{fmt(ok)}✓</span> : null}
                      {bad ? <span style={{ color: 'var(--danger)', marginLeft: 4 }}>{fmt(bad)}✗</span> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* events by outcome */}
        {showOutcome ? (
          <div className="pgd-sec">
            <div className="pgd-sec__h">Events by outcome</div>
            <div className="pgd-out">
              {ev.succeeded ? <span style={{ width: `${Math.round((ev.succeeded / evTotal) * 100)}%`, background: 'var(--success)' }} title={`Succeeded ${fmt(ev.succeeded)}`} /> : null}
              {ev.failed ? <span style={{ width: `${Math.round((ev.failed / evTotal) * 100)}%`, background: 'var(--danger)' }} title={`Failed ${fmt(ev.failed)}`} /> : null}
              {neutral ? <span style={{ width: `${Math.round((neutral / evTotal) * 100)}%`, background: 'var(--fill-2)' }} title={`Other ${fmt(neutral)}`} /> : null}
            </div>
            <div className="pgd-out-key">
              {ev.succeeded ? <span><i className="pgd-dot" style={{ background: 'var(--success)' }} />Succeeded {fmt(ev.succeeded)}</span> : null}
              {ev.failed ? <span><i className="pgd-dot" style={{ background: 'var(--danger)' }} />Failed {fmt(ev.failed)}</span> : null}
              {neutral ? <span><i className="pgd-dot" style={{ background: 'var(--text-3)' }} />Other {fmt(neutral)}</span> : null}
            </div>
          </div>
        ) : null}

        {/* themes */}
        {clusters.length ? (
          <div className="pgd-sec">
            <div className="pgd-sec__h">Themes <span className="mono">{clusters.length}</span></div>
            <div className="pgd-themes">
              {clusters.map((c, i) => (
                <div className="pgd-theme" key={i}>
                  <span className="pgd-theme__n">{fmt(c.count)}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="pgd-theme__t">{c.title}</span>
                    {(c.source_mix || []).length ? (
                      <span className="pgd-theme__mix">
                        {(c.source_mix || []).slice(0, 6).map((s) => (
                          <span key={s.integration}><i className="pgd-dot" style={{ background: dotColor(s.integration) }} />{s.integration} {fmt(s.total)}</span>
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
          <div className="pgd-hyp"><span className="pgd-hyp__i">🧠</span><span className="pgd-hyp__t">{data.primary_hypothesis}</span></div>
        ) : null}

        {/* footer */}
        <div className="pgd-foot">
          Live counts from the Initiatives engine · no raw signals stored on this page
          {tc && (tc.i || tc.e) ? <span> · internal {fmt(tc.i)} · events {fmt(tc.e)}</span> : null}
        </div>
      </div>
      {dropdown}
    </>
  );
}
