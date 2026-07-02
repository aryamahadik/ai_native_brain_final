'use client';
// Launches — re-skinned onto atmos-ui (Path A: data/state/handlers/API UNCHANGED, only
// presentation swapped). Adopts app3's Launches design language: `.phead` header, `.seg--box`
// outcome segment, `.ctxbar` filter context, `.lgrid` outcome-graph grid, atmos EmptyState /
// Skeleton. Scoped under `.atmos-ui`; the shell/split structural containers stay in launches.css.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getLaunches } from '@/lib/launchesApi';
import { lockMeasure, takeMeasureReading } from '@/lib/initiativesApi';
import { toast } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { Icon, Button, Chip, Skeleton, EmptyState } from '@/components/atmos-ui';
import LaunchesSubnav from './LaunchesSubnav';
import MeasureGraphCard from './MeasureGraphCard';
import './launches.css';

const IMPACT_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

export default function LaunchesPage({ onOpenInitiative }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [filters, setFilters] = useState({ outcome: 'all', product: 'all', owner: 'all', impact: 'all' });

  const load = useCallback((silent = false) => {
    if (!silent) { setData(null); setError(null); }
    return getLaunches()
      .then((r) => { setData(r); setError(null); })
      .catch((e) => { setData((d) => d || { metrics: [], candidates: [], counts: {}, by_owner: [], by_impact: [], by_product: [], initiative_count: 0 }); setError(e.message || 'Could not load launches'); });
  }, []);

  useEffect(() => { load(); }, [load]);

  const metrics = data?.metrics || [];
  const candidates = data?.candidates || [];
  const counts = data?.counts || { all: 0, improving: 0, regressing: 0, awaiting: 0, candidates: 0 };

  const matchFacet = useCallback((m) => {
    if (filters.product !== 'all' && m.product_name !== filters.product) return false;
    if (filters.owner !== 'all' && (m.owner?.id || '') !== filters.owner) return false;
    if (filters.impact !== 'all' && m.impact !== filters.impact) return false;
    return true;
  }, [filters]);

  // The main grid depends on the outcome lane; candidates get their own lane / trailing strip.
  const shownTracked = useMemo(() => metrics.filter((m) => {
    if (!matchFacet(m)) return false;
    if (filters.outcome === 'good') return m.good === true;
    if (filters.outcome === 'bad') return m.good === false;
    if (filters.outcome === 'awaiting') return m.good === null || m.good === undefined;
    return true; // 'all'
  }), [metrics, filters.outcome, matchFacet]);

  const shownCandidates = useMemo(() => candidates.filter(matchFacet), [candidates, matchFacet]);

  const toInit = (m) => ({
    id: m.initiative_id, name: m.initiative_name, human_id: m.human_id,
    product_name: m.product_name, impact: m.impact, owner: m.owner,
  });

  const doLock = useCallback((m) => {
    setBusyId(m.initiative_id);
    lockMeasure(m.initiative_id)
      .then(() => { toast(`Now tracking “${m.label}”`, { type: 'success' }); return load(true); })
      .catch((e) => toast(e.message || 'Could not lock the metric', { type: 'error' }))
      .finally(() => setBusyId(null));
  }, [load]);

  const doRead = useCallback((m) => {
    setBusyId(m.initiative_id);
    toast(`Measuring “${m.label}” over the current window…`);
    takeMeasureReading(m.initiative_id, { current: true })
      .then((r) => { toast(`Reading recorded · ${r?.reading?.value_display ?? ''}`.trim(), { type: 'success' }); return load(true); })
      .catch((e) => toast(e.message || 'Could not take a reading', { type: 'error' }))
      .finally(() => setBusyId(null));
  }, [load]);

  const ctxChips = [];
  if (filters.product !== 'all') ctxChips.push({ kind: 'product', label: filters.product });
  if (filters.owner !== 'all') {
    const hit = [...metrics, ...candidates].find((m) => (m.owner?.id || '') === filters.owner);
    ctxChips.push({ kind: 'owner', label: hit?.owner?.name || filters.owner, avatar: hit?.owner });
  }
  if (filters.impact !== 'all') ctxChips.push({ kind: 'impact', label: IMPACT_LABEL[filters.impact] || filters.impact });

  if (data === null) {
    return (
      <div className="atmos-ui lx-page">
        <div className="view__pad view__pad--wide">
          <Skeleton style={{ height: 120, marginBottom: 16 }} />
          <Skeleton style={{ height: 48, maxWidth: 320 }} />
        </div>
      </div>
    );
  }

  const anyContent = metrics.length > 0 || candidates.length > 0;
  const showCandidateStrip = candidates.length > 0 && (filters.outcome === 'all' || filters.outcome === 'candidates');
  const candidateOnlyLane = filters.outcome === 'candidates';

  const SEG = [
    ['all', 'All', counts.all || 0],
    ['good', 'Improving', counts.improving || 0],
    ['bad', 'Regressing', counts.regressing || 0],
  ];

  return (
    <div className="atmos-ui lx-page">
      <div className="lx-shell">
        <LaunchesSubnav
          counts={counts}
          byOwner={data.by_owner || []}
          byImpact={data.by_impact || []}
          byProduct={data.by_product || []}
          filters={filters}
          onOutcome={(v) => setFilters((f) => ({ ...f, outcome: v }))}
          onOwner={(o) => setFilters((f) => ({ ...f, owner: f.owner === o ? 'all' : o }))}
          onImpact={(im) => setFilters((f) => ({ ...f, impact: f.impact === im ? 'all' : im }))}
          onProduct={(p) => setFilters((f) => ({ ...f, product: f.product === p ? 'all' : p }))}
          onClear={() => setFilters((f) => ({ ...f, product: 'all', owner: 'all', impact: 'all' }))}
        />

        <div className="lx-main">
          <div className="view__pad view__pad--wide">
            <div className="phead">
              <div className="phead__title">
                <div className="eyebrow">POST-SHIP OUTCOMES</div>
                <h1>Launches</h1>
                <div className="phead__sub">
                  <span className="num">{counts.all || 0}</span>
                  <span>tracked metric{counts.all === 1 ? '' : 's'}</span>
                  <span>·</span>
                  <span>from {data.initiative_count || 0} initiative{data.initiative_count === 1 ? '' : 's'}</span>
                  {counts.regressing > 0 && (
                    <>
                      <span>·</span>
                      <span style={{ color: 'var(--danger)' }}>{counts.regressing} regressing</span>
                    </>
                  )}
                  {counts.candidates > 0 && (
                    <>
                      <span>·</span>
                      <span style={{ color: 'var(--accent)', fontWeight: 500 }}>{counts.candidates} ready to track</span>
                    </>
                  )}
                </div>
              </div>
              <span className="seg seg--box">
                {SEG.map(([k, label, n]) => (
                  <button
                    key={k}
                    type="button"
                    className={`seg__item${filters.outcome === k ? ' seg__item--active' : ''}`}
                    onClick={() => setFilters((f) => ({ ...f, outcome: k }))}
                  >
                    {label} <span className="seg__n">{n}</span>
                  </button>
                ))}
              </span>
            </div>

            {ctxChips.length > 0 && (
              <div className="ctxbar">
                <span className="row gap2" style={{ flexWrap: 'wrap', fontSize: 'var(--t-sm)' }}>
                  <Icon name="filter" size={14} />
                  {ctxChips.map((c, i) => (
                    <span key={c.kind} className="row gap2">
                      {i > 0 && <span className="faint">·</span>}
                      <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                        {c.kind === 'owner' ? 'Owner' : c.kind === 'product' ? 'Product' : 'Impact'}
                      </span>
                      {c.kind === 'owner' && (
                        <RealAvatar id={c.avatar?.avatar} seed={c.label} size={18} rounded style={{ borderRadius: '50%' }} />
                      )}
                      <b className="strong">{c.label}</b>
                    </span>
                  ))}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setFilters((f) => ({ ...f, product: 'all', owner: 'all', impact: 'all' }))}>
                  Clear
                </Button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="row gap2"
                style={{ marginBottom: 14, padding: '10px 14px', border: '1px solid var(--danger-weak)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)', borderRadius: 'var(--r)' }}
              >
                {error}
              </div>
            )}

            {!anyContent ? (
              <EmptyState icon="rocket" title="No outcome metrics yet">
                Every investigation derives a North-Star metric for the initiative it creates. Open an initiative&apos;s Measure tab and lock its metric — post-ship readings then appear here as improving / regressing outcome graphs.
              </EmptyState>
            ) : (
              <>
                {!candidateOnlyLane && (
                  shownTracked.length > 0 ? (
                    <div className="lgrid">
                      {shownTracked.map((m) => (
                        <MeasureGraphCard
                          key={m.initiative_id}
                          graph={m}
                          initiative={toInit(m)}
                          showFrom
                          busy={busyId === m.initiative_id}
                          onRead={doRead}
                          onClick={onOpenInitiative ? (it) => onOpenInitiative(it.id) : undefined}
                        />
                      ))}
                    </div>
                  ) : (
                    <EmptyState icon="filter" title="No tracked metrics match this filter">
                      Adjust the filters, or lock a candidate below to start tracking it.
                    </EmptyState>
                  )
                )}

                {showCandidateStrip && shownCandidates.length > 0 && (
                  <section style={{ marginTop: 26 }}>
                    <div
                      className="row gap3"
                      style={{ flexWrap: 'wrap', alignItems: 'baseline', paddingTop: 18, marginTop: 6, borderTop: '1px dashed var(--hairline)', marginBottom: 12 }}
                    >
                      <span className="eyebrow eyebrow--accent">READY TO TRACK</span>
                      <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Derived metrics awaiting a lock — locking sets the baseline and starts the outcome graph.</span>
                    </div>
                    <div className="lgrid">
                      {shownCandidates.map((m) => (
                        <MeasureGraphCard
                          key={m.initiative_id}
                          graph={m}
                          initiative={toInit(m)}
                          showFrom
                          busy={busyId === m.initiative_id}
                          onLock={doLock}
                          onClick={onOpenInitiative ? (it) => onOpenInitiative(it.id) : undefined}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
