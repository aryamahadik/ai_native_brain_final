'use client';

import { useEffect, useState } from 'react';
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
    <div >
      <div >
        <AtmosphorLogo height={26} />
        {onClose ? (
          <Button variant="ghost" size="sm" pill onClick={onClose}>Cancel</Button>
        ) : onLogout ? (
          <Button variant="ghost" size="sm" pill onClick={onLogout}>Sign out</Button>
        ) : null}
      </div>

      <header >
        <span >Choose a plan</span>
        <h1 >{title || `Pick the plan that fits${user?.name ? `, ${user.name}` : ''}`}</h1>
        <p >{subtitle || 'You can change or upgrade anytime in Settings → Plan & usage. No card required while testing.'}</p>
        {onJoinInstead && (
          <p  >
            Joining a teammate’s workspace?{' '}
            <button type="button"   onClick={onJoinInstead}>
              Use an invite instead
            </button>
          </p>
        )}
      </header>

      {error && <div >{error}</div>}

      {!plans ? (
        <div >Loading plans…</div>
      ) : (
        <div >
          {plans.map((p) => {
            const isCurrent = currentPlan && currentPlan === p.key;
            return (
              <div  key={p.key}>
                {p.highlight && <Chip mono accent >Most popular</Chip>}
                <div >{p.name}</div>
                <div >{p.blurb}</div>
                <div >
                  <span >${(p.platform_fee || 0).toLocaleString()}</span>
                  <span >/mo</span>
                </div>
                <ul >
                  <li><b >{plural(p.max_workspaces, 'workspace')}</b></li>
                  <li>{plural(p.max_seats, 'seat')}</li>
                  <li>{fmtCount(p.signals_per_day)} signals / day</li>
                  <li>{p.signal_overage_per_m ? `$${p.signal_overage_per_m}/M overage` : 'Custom overage'}</li>
                  <li>{p.scraping === 'unlimited' ? 'Unlimited scraping' : 'Pay-as-you-go scraping'}</li>
                  <li >Custom integrations</li>
                  <li >SSO / SCIM</li>
                  <li >{p.support}</li>
                </ul>
                <Button
                  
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
