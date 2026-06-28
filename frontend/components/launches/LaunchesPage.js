'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { listInitiatives } from '@/lib/initiativesApi';
import { buildMeasureGraph, impactLabel, ownerKey } from '@/lib/measureGraph';
import { Avatar as RealAvatar } from '@/lib/avatars';
import LaunchesSubnav from './LaunchesSubnav';
import MeasureGraphCard from './MeasureGraphCard';
import './launches.css';

function Icon({ id, size = 14 }) {
  return <svg className="lx-ic" width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

export default function LaunchesPage({ onOpenInitiative }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState({ outcome: 'all', product: 'all', owner: 'all', impact: 'all' });

  const load = useCallback(() => {
    setError(null);
    listInitiatives()
      .then((r) => setItems(r.items || []))
      .catch((e) => {
        setItems([]);
        setError(e.message || 'Could not load initiatives');
      });
  }, []);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  const all = useMemo(() => {
    if (!items) return [];
    return items
      .filter((it) => !it.archived)
      .map((init) => {
        const g = buildMeasureGraph(init);
        return g ? { g, init } : null;
      })
      .filter(Boolean);
  }, [items]);

  const shown = useMemo(() => all.filter((x) => {
    if (filters.outcome === 'good' && !x.g.good) return false;
    if (filters.outcome === 'bad' && x.g.good) return false;
    if (filters.product !== 'all' && x.init.product_name !== filters.product) return false;
    if (filters.owner !== 'all' && ownerKey(x.init) !== filters.owner) return false;
    if (filters.impact !== 'all' && x.init.impact !== filters.impact) return false;
    return true;
  }), [all, filters]);

  const initCount = useMemo(() => new Set(all.map((x) => x.init.id)).size, [all]);
  const nBad = all.filter((x) => !x.g.good).length;

  const ctxChips = [];
  if (filters.product !== 'all') ctxChips.push({ kind: 'product', label: filters.product });
  if (filters.owner !== 'all') {
    const hit = all.find((x) => ownerKey(x.init) === filters.owner);
    ctxChips.push({ kind: 'owner', label: hit?.init.owner?.name || filters.owner, avatar: hit?.init.owner });
  }
  if (filters.impact !== 'all') ctxChips.push({ kind: 'impact', label: impactLabel(filters.impact) });

  if (items === null) {
    return (
      <div className="lx-page">
        <div className="lx-skel" />
        <div className="lx-skel lx-skel--short" />
      </div>
    );
  }

  return (
    <div className="lx-page">
      <div className="lx-shell">
        <LaunchesSubnav
          all={all}
          filters={filters}
          onOutcome={(v) => setFilters((f) => ({ ...f, outcome: v }))}
          onOwner={(o) => setFilters((f) => ({ ...f, owner: f.owner === o ? 'all' : o }))}
          onImpact={(im) => setFilters((f) => ({ ...f, impact: f.impact === im ? 'all' : im }))}
          onProduct={(p) => setFilters((f) => ({ ...f, product: f.product === p ? 'all' : p }))}
          onClear={() => setFilters((f) => ({ ...f, product: 'all', owner: 'all', impact: 'all' }))}
        />

        <div className="lx-main">
          <header className="lx-head">
            <div className="lx-head-titles">
              <div className="lx-eyebrow">Post-ship outcomes</div>
              <h1 className="lx-title">Launches</h1>
              <div className="lx-sub">
                <span className="lx-sub-num">{all.length}</span>
                <span>tracked metrics</span>
                <span className="lx-sub-sep">·</span>
                <span>from {initCount} initiatives</span>
                {nBad > 0 && (
                  <>
                    <span className="lx-sub-sep">·</span>
                    <span className="lx-sub-warn">{nBad} regressing</span>
                  </>
                )}
              </div>
            </div>
            <div className="lx-seg">
              {[
                ['all', 'All', all.length],
                ['good', 'Improving', all.length - nBad],
                ['bad', 'Regressing', nBad],
              ].map(([k, label, n]) => (
                <button
                  key={k}
                  type="button"
                  className={`lx-seg-item${filters.outcome === k ? ' lx-seg-item--on' : ''}`}
                  onClick={() => setFilters((f) => ({ ...f, outcome: k }))}
                >
                  {label} <span className="lx-seg-n">{n}</span>
                </button>
              ))}
            </div>
          </header>

          {ctxChips.length > 0 && (
            <div className="lx-ctxbar">
              <div className="lx-ctxbar-left">
                <Icon id="i-filter" size={14} />
                {ctxChips.map((c, i) => (
                  <span key={c.kind} className="lx-ctxchip">
                    {i > 0 && <span className="lx-ctxsep">·</span>}
                    <span className="lx-ctxlbl">{c.kind === 'owner' ? 'Owner' : c.kind === 'product' ? 'Product' : 'Impact'}</span>
                    {c.kind === 'owner' && (
                      <RealAvatar id={c.avatar?.avatar} seed={c.label} size={18} rounded style={{ borderRadius: '50%' }} />
                    )}
                    <b>{c.label}</b>
                  </span>
                ))}
              </div>
              <button type="button" className="lx-btn lx-btn--ghost" onClick={() => setFilters((f) => ({ ...f, product: 'all', owner: 'all', impact: 'all' }))}>
                Clear
              </button>
            </div>
          )}

          {error && <div className="lx-error" role="alert">{error}</div>}

          {shown.length > 0 ? (
            <div className="lx-grid">
              {shown.map(({ g, init }) => (
                <MeasureGraphCard
                  key={init.id}
                  graph={g}
                  initiative={init}
                  showFrom
                  onClick={onOpenInitiative ? (it) => onOpenInitiative(it.id) : undefined}
                />
              ))}
            </div>
          ) : (
            <div className="lx-empty">
              <div className="lx-empty-title">No metrics match this filter</div>
              <p>Lock a North-Star metric on an initiative&apos;s Measure tab after shipping — post-ship readings appear here as outcome graphs.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
