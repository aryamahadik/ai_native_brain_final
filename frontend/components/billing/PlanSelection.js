'use client';

// Re-skinned onto atmos-ui (Path A: state/handlers/API calls UNCHANGED, only presentation
// swapped). Plan tiles as `.card` surfaces; the recommended (highlight) plan carries the ONE
// accent (its Choose CTA is the single orange action); every other CTA recedes. Pill Buttons
// (human-facing onboarding register). Scoped under `.atmos-ui`; structural layout stays in
// PlanSelection.css.
import { useEffect, useState } from 'react';
import './PlanSelection.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { Button, Chip } from '@/components/atmos-ui';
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
    <div className="atmos-ui plan-shell">
      <div className="plan-topbar">
        <AtmosphorLogo height={26} />
        {onClose ? (
          <Button variant="ghost" size="sm" pill onClick={onClose}>Cancel</Button>
        ) : onLogout ? (
          <Button variant="ghost" size="sm" pill onClick={onLogout}>Sign out</Button>
        ) : null}
      </div>

      <header className="plan-head">
        <span className="eyebrow eyebrow--accent">Choose a plan</span>
        <h1 className="plan-title">{title || `Pick the plan that fits${user?.name ? `, ${user.name}` : ''}`}</h1>
        <p className="plan-sub faint">{subtitle || 'You can change or upgrade anytime in Settings → Plan & usage. No card required while testing.'}</p>
        {onJoinInstead && (
          <p className="plan-sub faint" style={{ marginTop: 'var(--s2)' }}>
            Joining a teammate’s workspace?{' '}
            <button type="button" className="plan-textbtn" style={{ textDecoration: 'underline' }} onClick={onJoinInstead}>
              Use an invite instead
            </button>
          </p>
        )}
      </header>

      {error && <div className="plan-error">{error}</div>}

      {!plans ? (
        <div className="plan-loading faint">Loading plans…</div>
      ) : (
        <div className="plan-grid">
          {plans.map((p) => {
            const isCurrent = currentPlan && currentPlan === p.key;
            return (
              <div className={`card plan-card${p.highlight ? ' plan-card--featured' : ''}`} key={p.key}>
                {p.highlight && <Chip mono accent className="plan-badge">Most popular</Chip>}
                <div className="plan-card-name strong">{p.name}</div>
                <div className="plan-card-blurb faint">{p.blurb}</div>
                <div className="plan-card-price">
                  <span className="plan-card-amt mono">${(p.platform_fee || 0).toLocaleString()}</span>
                  <span className="plan-card-per faint">/mo</span>
                </div>
                <ul className="plan-feats">
                  <li><b className="strong">{plural(p.max_workspaces, 'workspace')}</b></li>
                  <li>{plural(p.max_seats, 'seat')}</li>
                  <li>{fmtCount(p.signals_per_day)} signals / day</li>
                  <li>{p.signal_overage_per_m ? `$${p.signal_overage_per_m}/M overage` : 'Custom overage'}</li>
                  <li>{p.scraping === 'unlimited' ? 'Unlimited scraping' : 'Pay-as-you-go scraping'}</li>
                  <li className={p.custom_integrations ? 'is-on' : 'is-off'}>Custom integrations</li>
                  <li className={p.sso ? 'is-on' : 'is-off'}>SSO / SCIM</li>
                  <li className="plan-feat-muted faint">{p.support}</li>
                </ul>
                <Button
                  className="plan-cta"
                  pill
                  variant={p.highlight ? 'accent' : 'default'}
                  disabled={!!busy || isCurrent}
                  onClick={() => choose(p.key)}
                >
                  {isCurrent ? 'Current plan' : busy === p.key ? 'Selecting…' : `Choose ${p.name}`}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
