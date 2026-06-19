'use client';

import { useEffect, useState } from 'react';
import './PlanSelection.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import billingApi from '@/lib/billingApi';

// Post-login plan picker (the gate shown when an account hasn't chosen a plan). MOCK checkout — no
// Stripe yet: selecting a plan just assigns it and returns the refreshed session payload, which the
// app root applies to move on to workspace onboarding.
function fmtCount(n, unit) {
  if (n === null || n === undefined) return 'Unlimited';
  if (n >= 1_000_000) return `${n / 1_000_000}M${unit ? ` ${unit}` : ''}`;
  if (n >= 1_000) return `${n / 1_000}K${unit ? ` ${unit}` : ''}`;
  return `${n}${unit ? ` ${unit}` : ''}`;
}
function plural(n, word) {
  if (n === null || n === undefined) return `Unlimited ${word}s`;
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export default function PlanSelection({ user, onSelected, onLogout, currentPlan, title, subtitle, onClose, onJoinInstead }) {
  const [plans, setPlans] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    billingApi.plans()
      .then((r) => setPlans(r.plans || []))
      .catch((e) => setError(e.message || 'Could not load plans.'));
  }, []);

  async function choose(key) {
    setError('');
    setBusy(key);
    try {
      const payload = await billingApi.selectPlan(key);
      onSelected?.(payload);
    } catch (e) {
      setError(e.message || 'Could not select that plan.');
      setBusy('');
    }
  }

  return (
    <div className="plan-shell">
      <div className="plan-topbar">
        <AtmosphorLogo height={26} />
        {onClose ? (
          <button type="button" className="plan-textbtn" onClick={onClose}>Cancel</button>
        ) : onLogout ? (
          <button type="button" className="plan-textbtn" onClick={onLogout}>Sign out</button>
        ) : null}
      </div>

      <header className="plan-head">
        <span className="plan-eyebrow">Choose a plan</span>
        <h1 className="plan-title">{title || `Pick the plan that fits${user?.name ? `, ${user.name}` : ''}`}</h1>
        <p className="plan-sub">{subtitle || 'You can change or upgrade anytime in Settings → Plan & usage. No card required while testing.'}</p>
        {onJoinInstead && (
          <p className="plan-sub" style={{ marginTop: 6 }}>
            Joining a teammate’s workspace?{' '}
            <button type="button" className="plan-textbtn" style={{ textDecoration: 'underline' }} onClick={onJoinInstead}>
              Use an invite instead
            </button>
          </p>
        )}
      </header>

      {error && <div className="plan-error">{error}</div>}

      {!plans ? (
        <div className="plan-loading">Loading plans…</div>
      ) : (
        <div className="plan-grid">
          {plans.map((p) => {
            const isCurrent = currentPlan && currentPlan === p.key;
            return (
              <div className={`plan-card${p.highlight ? ' plan-card--featured' : ''}`} key={p.key}>
                {p.highlight && <div className="plan-badge">Most popular</div>}
                <div className="plan-card-name">{p.name}</div>
                <div className="plan-card-blurb">{p.blurb}</div>
                <div className="plan-card-price">
                  <span className="plan-card-amt">${(p.platform_fee || 0).toLocaleString()}</span>
                  <span className="plan-card-per">/mo</span>
                </div>
                <ul className="plan-feats">
                  <li><b>{plural(p.max_workspaces, 'workspace')}</b></li>
                  <li>{plural(p.max_seats, 'seat')}</li>
                  <li>{fmtCount(p.signals_per_day)} signals / day</li>
                  <li>{p.signal_overage_per_m ? `$${p.signal_overage_per_m}/M overage` : 'Custom overage'}</li>
                  <li>{p.scraping === 'unlimited' ? 'Unlimited scraping' : 'Pay-as-you-go scraping'}</li>
                  <li className={p.custom_integrations ? 'is-on' : 'is-off'}>Custom integrations</li>
                  <li className={p.sso ? 'is-on' : 'is-off'}>SSO / SCIM</li>
                  <li className="plan-feat-muted">{p.support}</li>
                </ul>
                <button
                  type="button"
                  className={`plan-cta${p.highlight ? ' plan-cta--primary' : ''}`}
                  disabled={!!busy || isCurrent}
                  onClick={() => choose(p.key)}
                >
                  {isCurrent ? 'Current plan' : busy === p.key ? 'Selecting…' : `Choose ${p.name}`}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
