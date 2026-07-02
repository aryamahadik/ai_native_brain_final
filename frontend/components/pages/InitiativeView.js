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
      <div  ref={pickRef}>
        <div ><span >🎯</span> Map an initiative</div>
        <input  autoFocus placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div >
          {items === null ? <div >Loading…</div>
            : filtered.length === 0 ? <div >No initiatives yet. Create one from a completed investigation.</div>
              : filtered.map((it) => (
                <button type="button" key={it.id}  onClick={() => choose(it)}>
                  <span >🎯</span>
                  <span >
                    <span >{it.label}</span>
                    {it.sub ? <span >{it.sub}{it.signals ? ` · ${fmt(it.signals)} signals` : ''}</span> : null}
                  </span>
                </button>
              ))}
        </div>
      </div>
    );
  }

  // ── LOADING / ERROR / GONE ──
  if (state === 'loading' && !data) return <div ><div  /><div  /><div  /></div>;
  if (state === 'gone') {
    return (
      <div >
        <span >🎯</span>
        <div >
          <div >{block.label || 'This initiative'} is no longer available</div>
          <div >It may have been deleted.</div>
        </div>
        {onChange ? <button type="button"  onClick={() => setPicking(true)}>Pick another</button> : null}
      </div>
    );
  }
  if (state === 'error' && !data) {
    return (
      <div >
        <span >⚠️</span>
        <div >
          <div >Couldn’t load {block.label || 'this initiative'}</div>
          <div >The server may be starting up.</div>
        </div>
        <button type="button"  onClick={load}>Retry</button>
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
    <div >
      {/* header */}
      <div >
        <span >🎯</span>
        <div >
          <div >{data.name}</div>
          <div >
            {data.stage ? <span >{STAGE_LABEL[data.stage] || data.stage}</span> : null}
            {data.category ? <span >{CAT_LABEL[data.category] || data.category}</span> : null}
            {data.impact ? <span >{data.impact} impact</span> : null}
          </div>
        </div>
        {onChange ? <button type="button"  title="Map a different initiative" onClick={() => setPicking(true)}>Change</button> : null}
      </div>

      {/* key metrics */}
      <div >
        <div >
          <div >{fmt(data.signals_total)}</div>
          <div >Signals</div>
        </div>
        <div >
          <div >{fmt(ev.total)}</div>
          <div >Events</div>
        </div>
        <div >
          <div >{fmt((data.integrations || []).length || byInteg.length)}</div>
          <div >Integrations</div>
        </div>
        <div >
          <div >{pct}%</div>
          <div >Confidence</div>
          <div ><span   /></div>
        </div>
      </div>

      {/* problem statement — who / what / when / impact (the stored schema) */}
      {hasProblem ? (
        <div >
          {[['Who', ps.who], ['What', ps.what], ['When', ps.when], ['Impact', ps.impact]]
            .filter(([, v]) => v).map(([k, v]) => <p key={k}><b>{k}</b> {v}</p>)}
        </div>
      ) : null}

      {/* signals by integration — the core "counts by category" */}
      {byInteg.length ? (
        <div >
          <div >Signals by integration</div>
          <div >
            {byInteg.map((m) => {
              const total = m.total || 0;
              const ok = m.success || 0, bad = m.failure || 0;
              return (
                <div  key={m.integration}>
                  <span ><span   />{m.integration}</span>
                  <span >
                    <span   />
                  </span>
                  <span >
                    {fmt(total)}
                    {(ok || bad) ? <span >{ok ? <span >{fmt(ok)}✓</span> : null}{bad ? <span >{fmt(bad)}✗</span> : null}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* outcome breakdown — only when there's a real success/failure split */}
      {showOutcome ? (
        <div >
          <div >Events by outcome</div>
          <div >
            <div >
              {ev.succeeded ? <span   title={`Succeeded ${fmt(ev.succeeded)}`} /> : null}
              {ev.failed ? <span   title={`Failed ${fmt(ev.failed)}`} /> : null}
              {neutral ? <span   title={`Other ${fmt(neutral)}`} /> : null}
            </div>
            <div >
              {ev.succeeded ? <span><i  />Succeeded {fmt(ev.succeeded)}</span> : null}
              {ev.failed ? <span><i  />Failed {fmt(ev.failed)}</span> : null}
              {neutral ? <span><i  />Other {fmt(neutral)}</span> : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* themes / clusters */}
      {clusters.length ? (
        <div >
          <div >Themes <span >{clusters.length}</span></div>
          <div >
            {clusters.map((c, i) => (
              <div  key={i}>
                <span >{fmt(c.count)}</span>
                <span >
                  <span >{c.title}</span>
                  {(c.source_mix || []).length ? (
                    <span >
                      {(c.source_mix || []).slice(0, 6).map((s) => (
                        <span  key={s.integration}><span   />{s.integration} {fmt(s.total)}</span>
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
        <div ><span >🧠</span><span >{data.primary_hypothesis}</span></div>
      ) : null}

      <div >
        Live counts from the Initiatives engine · no raw signals stored on this page
        {tc && (tc.i || tc.e) ? <span > · internal {fmt(tc.i)} · events {fmt(tc.e)}</span> : null}
      </div>
    </div>
  );
}
