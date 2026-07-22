'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getLaunches } from '@/lib/launchesApi';
import { lockMeasure, takeMeasureReading } from '@/lib/initiativesApi';
import { toast } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { Icon, Button, Chip, Skeleton, EmptyState } from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
import MeasureGraphCard from './MeasureGraphCard';

const IMPACT_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

export default function LaunchesPage({ onOpenInitiative, can = () => true }) {
  const canRead = can('launch.take_reading');   // lock a metric / take a reading = ELEVATED (admin/manager)
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [filters, setFilters] = useState({ outcome: 'all', product: 'all', owner: 'all', impact: 'all' });
  const [q, setQ] = useState('');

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
  const needle = q.trim().toLowerCase();
  const matchQ = (m) => !needle
    || `${m.label || ''} ${m.initiative_name || ''} ${m.product || ''}`.toLowerCase().includes(needle);
  const shownTracked = useMemo(() => metrics.filter((m) => {
    if (!matchFacet(m)) return false;
    if (!matchQ(m)) return false;
    if (filters.outcome === 'good') return m.good === true;
    if (filters.outcome === 'bad') return m.good === false;
    if (filters.outcome === 'awaiting') return m.good === null || m.good === undefined;
    return true; // 'all'
  }), [metrics, filters.outcome, matchFacet, needle]); // eslint-disable-line

  const shownCandidates = useMemo(() => candidates.filter((c) => matchFacet(c) && matchQ(c)), [candidates, matchFacet, needle]); // eslint-disable-line

  const toInit = (m) => ({
    id: m.initiative_id, name: m.initiative_name, human_id: m.human_id,
    product_name: m.product_name, impact: m.impact, owner: m.owner,
  });

  const doLock = useCallback((m) => {
    setBusyId(m.initiative_id);
    lockMeasure(m.initiative_id)
      .then(() => { toast(`Now tracking "${m.label}"`, { type: 'success' }); return load(true); })
      .catch((e) => toast(e.message || 'Could not lock the metric', { type: 'error' }))
      .finally(() => setBusyId(null));
  }, [load]);

  const doRead = useCallback((m) => {
    setBusyId(m.initiative_id);
    toast(`Measuring "${m.label}" over the current window…`);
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

  /* NOTE: this wrapper used to carry `alignItems:stretch + minHeight:100%`, which existed only
     to stretch the removed left rail to full height. Kept, it made the row a full viewport tall
     PLUS the page panel's bottom margin — i.e. a scrollbar with nothing to scroll. */
  if (data === null) {
    return (
      <div className="row">
          <div className="view">
          <div className="view__pad view__pad--wide">
            <Skeleton height={22} width={220} style={{ marginBottom: 10 }} />
            <Skeleton height={80} />
          </div>
        </div>
      </div>
    );
  }

  const anyContent = metrics.length > 0 || candidates.length > 0;
  const showCandidateStrip = candidates.length > 0 && (filters.outcome === 'all' || filters.outcome === 'candidates');
  const candidateOnlyLane = filters.outcome === 'candidates';


  return (
    <div className="row">
      <TopBarSearch value={q} onChange={setQ} placeholder="Search launches…" ariaLabel="Search launches" />

      <div className="view">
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
                    <span style={{ color: 'var(--text-3)' }}>{counts.candidates} ready to track</span>
                  </>
                )}
              </div>
            </div>
            {/* The "DELIVERY" left rail (Outcome · By owner · By impact · By product) was removed
                (2026-07-21) — all four were filters, so they collapse into this one dropdown,
                matching Initiatives. The outcome seg went with it: it duplicated the rail's
                Outcome group, and keeping both would have meant two controls for one value. */}
            <div className="row gap2">
              <SectionFilter
                ariaLabel="Filter launches"
                rows={[
                  { key: 'outcome', label: 'Outcome', value: filters.outcome,
                    onChange: (v) => setFilters((f) => ({ ...f, outcome: v })),
                    options: [
                      { value: 'all', label: 'All metrics', count: counts.all || 0 },
                      { value: 'good', label: 'Improving', count: counts.improving || 0 },
                      { value: 'bad', label: 'Regressing', count: counts.regressing || 0 },
                      ...(counts.awaiting > 0 ? [{ value: 'awaiting', label: 'Awaiting reading', count: counts.awaiting }] : []),
                      ...(counts.candidates > 0 ? [{ value: 'candidates', label: 'Ready to track', count: counts.candidates }] : []),
                    ] },
                  ...((data.by_owner || []).length ? [{ key: 'owner', label: 'Owner', value: filters.owner,
                    onChange: (v) => setFilters((f) => ({ ...f, owner: v })),
                    options: [{ value: 'all', label: 'All owners' },
                      ...(data.by_owner || []).map((o) => ({ value: o.key, label: o.name, count: o.count }))] }] : []),
                  ...((data.by_impact || []).length ? [{ key: 'impact', label: 'Impact', value: filters.impact,
                    onChange: (v) => setFilters((f) => ({ ...f, impact: v })),
                    options: [{ value: 'all', label: 'All impact' },
                      ...(data.by_impact || []).map((im) => ({ value: im.key, label: im.label, count: im.count }))] }] : []),
                  ...((data.by_product || []).length ? [{ key: 'product', label: 'Product', value: filters.product,
                    onChange: (v) => setFilters((f) => ({ ...f, product: v })),
                    options: [{ value: 'all', label: 'All products' },
                      ...(data.by_product || []).map((pr) => ({ value: pr.name, label: pr.name, count: pr.count }))] }] : []),
                ]}
              />
            </div>
          </div>

          {ctxChips.length > 0 && (
            <div className="ctxbar">
              <span className="row gap2">
                <Icon name="filter" size={14} />
                {ctxChips.map((c, i) => (
                  <span key={c.kind} className="row gap2">
                    {i > 0 && <span className="faint">·</span>}
                    <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                      {c.kind === 'owner' ? 'Owner' : c.kind === 'product' ? 'Product' : 'Impact'}
                    </span>
                    {/* same id + name-seed + size (20) as the subnav's by-owner avatars → one consistent avatar per user */}
                    {c.kind === 'owner' && (
                      <RealAvatar id={c.avatar?.avatar} seed={c.avatar?.name || c.label} size={20} rounded />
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
              className="chip"
              style={{ marginBottom: 12, color: 'var(--danger)', borderColor: 'var(--danger)' }}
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
                        onRead={canRead ? doRead : undefined}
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
                <section style={{ marginTop: 28 }}>
                  <div
                    className="row between"
                    style={{ marginBottom: 10, alignItems: 'baseline' }}
                  >
                    <span className="eyebrow">READY TO TRACK</span>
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
                        onLock={canRead ? doLock : undefined}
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
  );
}
