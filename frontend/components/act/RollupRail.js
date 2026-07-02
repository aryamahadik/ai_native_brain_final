// Act rollup rail — the live initiative health: turns RED when computed completion passes target, surfaces the
// CRITICAL CHAIN (clickable: jump to the Gantt), the Verifying/bounce counts, the timebox warning (a distinct
// amber signal), and Ship-when-complete.
// Re-skinned onto atmos-ui (Path A: all derived values/props/handlers UNCHANGED, only presentation swapped) —
// the rail is a DrailCard of separate semantic sections (right-rail cards KEEP SEPARATE), the critical chain is
// a MergedList, gates are KPIs, and the ONE accent is reserved for the enabled Ship CTA + the progress ring.
// The state signal reads via --danger / --warn tokens (no raw hex). Scoped under `.atmos-ui`.
import React from 'react';
import { DrailCard, DrailSection, MergedList, KPIs, Button, Icon } from '@/components/atmos-ui';
import { fmtDate } from './util';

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
    <aside className="atmos-ui act-rail">
      <DrailCard>
        <DrailSection>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <Ring pct={pct} red={red} />
            <div className="col" style={{ gap: 3, minWidth: 0 }}>
              <div className="strong" style={{ fontSize: 'var(--t-sm)', color: stateColor, letterSpacing: '-.01em' }}>
                {red ? `${rl.overrun_days || 0} day${rl.overrun_days === 1 ? '' : 's'} late` : atRisk ? 'Timebox at risk' : 'On track'}
              </div>
              <div className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>
                {done}/{total} done · {openBugs} open bug{openBugs === 1 ? '' : 's'}
              </div>
            </div>
          </div>
          <div className="row" style={{ marginTop: 14, gap: 0, borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
            <div className="col" style={{ flex: 1, gap: 3 }}>
              <span className="eyebrow">Finish</span>
              <span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{fmtDate(rl.computed_completion) || '—'}</span>
            </div>
            <div className="col" style={{ flex: 1, gap: 3, borderLeft: '1px solid var(--hairline)', paddingLeft: 14 }}>
              <span className="eyebrow">Target</span>
              <span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{fmtDate(rl.target_date) || 'not set'}</span>
            </div>
          </div>
        </DrailSection>

        {red && (rl.critical_chain || []).length > 0 && (
          <DrailSection>
            <span className="eyebrow row gap2" style={{ color: 'var(--danger)' }}>
              <Icon name="flag" size={13} /> What broke the deadline
            </span>
            <MergedList>
              {rl.critical_chain.map((c, i) => (
                <div
                  key={i}
                  className="col"
                  role="button"
                  onClick={onJump}
                  style={{ gap: 2, padding: '9px 11px', cursor: 'pointer' }}
                >
                  <div className="row gap2" style={{ alignItems: 'baseline' }}>
                    <span className="mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--text-3)', flex: 'none' }}>{c.ref}</span>
                    <span className="strong" style={{ fontSize: 'var(--t-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                  </div>
                  <span className="faint" style={{ fontSize: 'var(--t-2xs)' }}>{reason(c.reason)} · {c.assignee}</span>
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
          ]} style={{ marginTop: 4 }} />
        </DrailSection>

        {atRisk && !red && (
          <DrailSection>
            <div className="row gap2" style={{ alignItems: 'flex-start', fontSize: 'var(--t-xs)', color: 'var(--text-2)' }}>
              <Icon name="clock" size={13} style={{ color: 'var(--warn)', flex: 'none', marginTop: 1 }} />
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

function Ring({ pct, red }) {
  const r = 18, c = 2 * Math.PI * r, off = c * (1 - pct / 100);
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" style={{ flex: 'none' }}>
      <circle cx="23" cy="23" r={r} fill="none" stroke="var(--hairline)" strokeWidth="4" />
      <circle cx="23" cy="23" r={r} fill="none" stroke={red ? 'var(--danger)' : 'var(--accent)'} strokeWidth="4"
        strokeLinecap="round" strokeDasharray={c} strokeDashoffset={off} transform="rotate(-90 23 23)" />
      <text x="23" y="27" textAnchor="middle" fontFamily="var(--mono)" fontSize="12" fontWeight="500" fill="var(--text-strong)">{pct}%</text>
    </svg>
  );
}

function reason(k) {
  return ({ blocked: 'blocked', contention: 'contention', regression: 'regression bounce', latest: 'longest path' }[k] || k);
}
