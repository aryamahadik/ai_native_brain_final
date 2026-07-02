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
    <aside >
      <DrailCard>
        <DrailSection>
          <div  >
            <Ring pct={pct} red={red} />
            <div  >
              <div  >
                {red ? `${rl.overrun_days || 0} day${rl.overrun_days === 1 ? '' : 's'} late` : atRisk ? 'Timebox at risk' : 'On track'}
              </div>
              <div  >
                {done}/{total} done · {openBugs} open bug{openBugs === 1 ? '' : 's'}
              </div>
            </div>
          </div>
          <div  >
            <div  >
              <span >Finish</span>
              <span  >{fmtDate(rl.computed_completion) || '—'}</span>
            </div>
            <div  >
              <span >Target</span>
              <span  >{fmtDate(rl.target_date) || 'not set'}</span>
            </div>
          </div>
        </DrailSection>

        {red && (rl.critical_chain || []).length > 0 && (
          <DrailSection>
            <span  >
              <Icon name="flag" size={13} /> What broke the deadline
            </span>
            <MergedList>
              {rl.critical_chain.map((c, i) => (
                <div
                  key={i}
                  
                  role="button"
                  onClick={onJump}
                  
                >
                  <div  >
                    <span  >{c.ref}</span>
                    <span  >{c.title}</span>
                  </div>
                  <span  >{reason(c.reason)} · {c.assignee}</span>
                </div>
              ))}
            </MergedList>
          </DrailSection>
        )}

        <DrailSection>
          <span >Gates</span>
          <KPIs items={[
            { label: 'Verifying', value: verifying },
            { label: 'Bounced', value: bounced },
          ]}  />
        </DrailSection>

        {atRisk && !red && (
          <DrailSection>
            <div  >
              <Icon name="clock" size={13}  />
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
    <></>
  );
}

function reason(k) {
  return ({ blocked: 'blocked', contention: 'contention', regression: 'regression bounce', latest: 'longest path' }[k] || k);
}
