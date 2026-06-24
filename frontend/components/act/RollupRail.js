// Act rollup rail — the live initiative health: turns RED when computed completion passes target, surfaces the
// CRITICAL CHAIN (clickable: jump to the Gantt), the Verifying/bounce counts, the timebox warning (a distinct
// amber signal), and Ship-when-complete. Premium: a progress ring + clean stat rows.
import React from 'react';
import { Ic } from './icons';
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

  return (
    <aside className="act-rail">
      <section className={`act-card act-rollup act-rollup--${rl.state || 'on_track'}`}>
        <div className="act-rollup-head">
          <Ring pct={pct} red={red} />
          <div>
            <div className="act-rollup-state">{red ? `${rl.overrun_days || 0} day${rl.overrun_days === 1 ? '' : 's'} late` : atRisk ? 'Timebox at risk' : 'On track'}</div>
            <div className="act-rollup-sub">{done}/{total} done · {openBugs} open bug{openBugs === 1 ? '' : 's'}</div>
          </div>
        </div>
        <div className="act-rollup-dates">
          <div><span>Finish</span><b>{fmtDate(rl.computed_completion) || '—'}</b></div>
          <div><span>Target</span><b>{fmtDate(rl.target_date) || 'not set'}</b></div>
        </div>
      </section>

      {red && (rl.critical_chain || []).length > 0 && (
        <section className="act-card act-chain">
          <div className="act-eyebrow"><Ic k="warn" size={13} /> What broke the deadline</div>
          <ol className="act-chain-list">
            {rl.critical_chain.map((c, i) => (
              <li key={i} onClick={onJump} role="button">
                <span className="act-chain-ref">{c.ref}</span>
                <span className="act-chain-title">{c.title}</span>
                <span className="act-chain-why">{reason(c.reason)} · {c.assignee}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="act-card act-gates-card">
        <div className="act-eyebrow">Gates</div>
        <div className="act-gates-stat"><span><Ic k="shield" size={13} /> Verifying</span><b>{verifying}</b></div>
        <div className="act-gates-stat"><span><Ic k="bug" size={13} /> Bounced</span><b>{bounced}</b></div>
      </section>

      {atRisk && !red && (
        <section className="act-card act-timebox-warn">
          <Ic k="clock" size={13} /> {tb.warn_msg || 'Planned past the timebox.'}
        </section>
      )}

      <button className="act-launch" disabled={!allDone} onClick={onLaunch}
        title={allDone ? 'Ship and move to Measure' : 'Finish all tasks + close every bug first'}>
        <Ic k="rocket" size={15} /> {allDone ? 'Ship → Measure' : 'Ship when complete'}
      </button>
    </aside>
  );
}

function Ring({ pct, red }) {
  const r = 18, c = 2 * Math.PI * r, off = c * (1 - pct / 100);
  return (
    <svg className="act-ring" width="46" height="46" viewBox="0 0 46 46">
      <circle cx="23" cy="23" r={r} className="act-ring-bg" />
      <circle cx="23" cy="23" r={r} className={`act-ring-fg${red ? ' red' : ''}`} strokeDasharray={c} strokeDashoffset={off} transform="rotate(-90 23 23)" />
      <text x="23" y="27" textAnchor="middle" className="act-ring-txt">{pct}%</text>
    </svg>
  );
}

function reason(k) {
  return ({ blocked: 'blocked', contention: 'contention', regression: 'regression bounce', latest: 'longest path' }[k] || k);
}
