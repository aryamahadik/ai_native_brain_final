// Act rollup rail — the live initiative health: turns RED when computed completion passes target, surfaces the
// CRITICAL CHAIN (clickable: jump to the Gantt), the Verifying/bounce counts, the timebox warning (a distinct
// amber signal), and Ship-when-complete.
// Re-skinned onto atmos-ui (Path A: all derived values/props/handlers UNCHANGED, only presentation swapped) —
// the rail is a DrailCard of separate semantic sections (right-rail cards KEEP SEPARATE), the critical chain is
// a MergedList, gates are KPIs, and the ONE accent is reserved for the enabled Ship CTA + the progress ring.
// The state signal reads via --danger / --warn tokens (no raw hex). Scoped under `.atmos-ui`.
import React from 'react';
import { DrailCard, DrailSection, MergedList, KPIs, Ring, Button, Icon } from '@/components/atmos-ui';
import { fmtDate, ActAvatar } from './util';

export default function RollupRail({ rollup, tasks, meta, onLaunch, onJump }) {
  const rl = rollup || {};
  const counts = rl.counts || {};
  const verifying = counts.verifying || 0;
  const bounced = tasks.filter((t) => (t.gate || {}).bounced).length;
  const openBugs = rl.open_bugs || 0;
  const done = counts.done || 0;
  const total = rl.total || tasks.length || 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const red = rl.state === 'red';
  const atRisk = rl.state === 'at_risk';
  const tb = (meta || {}).timebox || {};
  const allDone = total > 0 && done === total && openBugs === 0;

  const stateColor = red ? 'var(--danger)' : atRisk ? 'var(--warn)' : 'var(--success)';

  return (
    <aside className="col gap3" style={{ width: 300, flex: 'none' }}>
      <DrailCard>
        <DrailSection>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <Ring value={pct / 100} size={40} stroke={4} />
            <div className="col" style={{ gap: 2 }}>
              <div className="strong" style={{ fontSize: 'var(--t-sm)', color: stateColor }}>
                {red ? `${rl.overrun_days || 0} day${rl.overrun_days === 1 ? '' : 's'} late` : atRisk ? 'Timebox at risk' : 'On track'}
              </div>
              <div className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>
                {done}/{total} done · {openBugs} open bug{openBugs === 1 ? '' : 's'}
              </div>
            </div>
          </div>
          <div className="col gap1" style={{ marginTop: 12 }}>
            <div className="row between">
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Finish</span>
              <span className="mono" style={{ fontSize: 'var(--t-xs)' }}>{fmtDate(rl.computed_completion) || '—'}</span>
            </div>
            <div className="row between">
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Target</span>
              <span className="mono" style={{ fontSize: 'var(--t-xs)' }}>{fmtDate(rl.target_date) || 'not set'}</span>
            </div>
          </div>
        </DrailSection>

        {red && (rl.critical_chain || []).length > 0 && (
          <DrailSection>
            <span className="row gap1 eyebrow" style={{ color: 'var(--danger)', alignItems: 'center', marginBottom: 8 }}>
              <Icon name="flag" size={13} /> What broke the deadline
            </span>
            <MergedList>
              {rl.critical_chain.map((c, i) => (
                <div
                  key={i}
                  className="col gap1"
                  role="button"
                  onClick={onJump}
                  style={{ padding: '9px 10px', cursor: 'pointer' }}
                >
                  <div className="row gap2" style={{ alignItems: 'baseline' }}>
                    <span className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-3)' }}>{c.ref}</span>
                    <span style={{ fontSize: 'var(--t-sm)' }}>{c.title}</span>
                  </div>
                  <span className="faint mono row gap1" style={{ fontSize: 'var(--t-xs)', alignItems: 'center' }}>
                    {reason(c.reason)} ·{' '}
                    <ActAvatar person={{ name: c.assignee, avatar: c.assignee_avatar }} size={14} />
                    {c.assignee}
                  </span>
                </div>
              ))}
            </MergedList>
          </DrailSection>
        )}

        <DrailSection>
          <span className="eyebrow">Gates</span>
          <KPIs items={[
            { label: 'Verifying', value: verifying },
            { label: 'Bounced', value: bounced },
          ]} style={{ marginTop: 8 }} />
        </DrailSection>

        {atRisk && !red && (
          <DrailSection>
            <div className="row gap2" style={{ alignItems: 'center', color: 'var(--warn)', fontSize: 'var(--t-sm)' }}>
              <Icon name="clock" size={13} />
              <span>{tb.warn_msg || 'Planned past the timebox.'}</span>
            </div>
          </DrailSection>
        )}
      </DrailCard>

      <Button
        variant={allDone ? 'accent' : 'default'}
        pill
        icon="rocket"
        disabled={!allDone}
        onClick={onLaunch}
        style={{ width: '100%', justifyContent: 'center' }}
        title={allDone ? 'Ship and move to Measure' : 'Finish all tasks + close every bug first'}
      >
        {allDone ? 'Ship → Measure' : 'Ship when complete'}
      </Button>
    </aside>
  );
}

function reason(k) {
  return ({ blocked: 'blocked', contention: 'contention', regression: 'regression bounce', latest: 'longest path' }[k] || k);
}
