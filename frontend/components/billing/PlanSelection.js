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
    <div
      className="col"
      style={onClose
        ? { gap: 24 }
        : { minHeight: '100vh', background: 'var(--bg)', padding: '40px 24px 64px' }}
    >
      <div className="row between" style={{ maxWidth: 1040, width: '100%', margin: '0 auto' }}>
        {onClose ? <span /> : <AtmosphorLogo height={26} />}
        {onClose ? (
          <Button variant="ghost" size="sm" pill onClick={onClose}>Cancel</Button>
        ) : onLogout ? (
          <Button variant="ghost" size="sm" pill onClick={onLogout}>Sign out</Button>
        ) : null}
      </div>

      <header className="col center" style={{ textAlign: 'center', maxWidth: 640, margin: '28px auto 0', gap: 8 }}>
        <span className="eyebrow eyebrow--accent">Choose a plan</span>
        <h1 className="h1">{title || `Pick the plan that fits${user?.name ? `, ${user.name}` : ''}`}</h1>
        <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
          {subtitle || 'You can change or upgrade anytime in Settings → Plan & usage. No card required while testing.'}
        </p>
        {onJoinInstead && (
          <p className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 2 }}>
            Joining a teammate’s workspace?{' '}
            <button
              type="button"
              className="bracket"
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit' }}
              onClick={onJoinInstead}
            >
              Use an invite instead
            </button>
          </p>
        )}
      </header>

      {error && (
        <div
          style={{
            maxWidth: 640, margin: '20px auto 0', padding: '10px 14px', borderRadius: 'var(--r)',
            background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)', textAlign: 'center',
          }}
        >
          {error}
        </div>
      )}

      {!plans ? (
        <div className="faint mono" style={{ textAlign: 'center', marginTop: 40, fontSize: 'var(--t-sm)' }}>Loading plans…</div>
      ) : (
        <div
          className="row wrap gap3"
          style={{ maxWidth: 1040, width: '100%', margin: '32px auto 0', alignItems: 'stretch', justifyContent: 'center' }}
        >
          {plans.map((p) => {
            const isCurrent = currentPlan && currentPlan === p.key;
            return (
              <div
                key={p.key}
                className="col bill__box"
                style={{
                  flex: '1 1 260px', maxWidth: 300, padding: 22, gap: 12, position: 'relative',
                  border: p.highlight ? '1.5px solid var(--accent-line)' : '1px solid var(--hairline)',
                  background: 'var(--over)', borderRadius: 'var(--r)',
                }}
              >
                {p.highlight && (
                  <Chip mono accent style={{ position: 'absolute', top: -11, left: 20 }}>Most popular</Chip>
                )}
                <div className="strong" style={{ fontSize: 'var(--t-lg)', marginTop: p.highlight ? 6 : 0 }}>{p.name}</div>
                <div className="faint" style={{ fontSize: 'var(--t-xs)', minHeight: 32 }}>{p.blurb}</div>
                <div className="row" style={{ alignItems: 'baseline', gap: 4 }}>
                  <span className="num display" style={{ fontSize: 32 }}>${(p.platform_fee || 0).toLocaleString()}</span>
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>/mo</span>
                </div>
                <ul className="col gap2" style={{ listStyle: 'none', padding: 0, margin: '6px 0 4px', fontSize: 'var(--t-sm)', color: 'var(--text-2)' }}>
                  <li><b className="strong">{plural(p.max_workspaces, 'workspace')}</b></li>
                  <li>{plural(p.max_seats, 'seat')}</li>
                  <li>{fmtCount(p.signals_per_day)} signals / day</li>
                  <li>{p.signal_overage_per_m ? `$${p.signal_overage_per_m}/M overage` : 'Custom overage'}</li>
                  <li>{p.scraping === 'unlimited' ? 'Unlimited scraping' : 'Pay-as-you-go scraping'}</li>
                  <li className="faint">Custom integrations</li>
                  <li className="faint">SSO / SCIM</li>
                  <li className="faint">{p.support}</li>
                </ul>
                <Button
                  variant={p.highlight ? 'accent' : 'default'}
                  pill
                  disabled={!!busy || isCurrent}
                  onClick={() => choose(p.key)}
                  style={{ width: '100%', justifyContent: 'center', marginTop: 'auto' }}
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
