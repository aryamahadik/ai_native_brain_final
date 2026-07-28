'use client';

import { useEffect, useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { Button } from '@/components/atmos-ui';
import billingApi from '@/lib/billingApi';
import './billing.css';

// Post-login plan picker (the gate shown when an account hasn't chosen a plan). MOCK checkout — no
// Stripe yet: selecting a plan just assigns it and returns the refreshed session payload, which the
// app root applies to move on to workspace onboarding.

export default function PlanSelection({ user, onSelected, onLogout, currentPlan, title, subtitle, onClose }) {
  const [plans, setPlans] = useState(null);
  const [busy, setBusy] = useState('');
  // Monthly ↔ annual. Display-only for now — the backend records the plan, not a cycle, and
  // inventing a cycle it does not store would be a lie on the receipt. The saving is real and
  // derived server-side (billing/plans.py ANNUAL_DISCOUNT), not restated here.
  const [cycle, setCycle] = useState('monthly');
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

  const annual = cycle === 'annual';
  // The discount comes from the server (one rule, one place — billing/plans.py). Fall back to the
  // published 15% only if an older payload has no field, rather than hardcoding a second source.
  const savePct = Math.round(((plans || []).find((p) => p.annual_discount != null)?.annual_discount ?? 0.15) * 100);
  const shownPrice = (p) => (annual && p.annual_monthly_equiv ? p.annual_monthly_equiv : (p.platform_fee || 0));

  return (
    <div
      className="col plan-selection"
      style={onClose
        ? { gap: 24 }
        : { minHeight: '100vh', background: 'var(--bg)', padding: '40px 24px 64px' }}
    >
      <div className="row between plan-selection__top" style={{ maxWidth: onClose ? 'none' : 1120, width: '100%', margin: '0 auto' }}>
        {onClose ? <span /> : <AtmosphorLogo height={26} />}
        {onClose ? (
          <Button variant="ghost" size="sm" pill onClick={onClose}>Cancel</Button>
        ) : onLogout ? (
          <Button variant="ghost" size="sm" pill onClick={onLogout}>Sign out</Button>
        ) : null}
      </div>

      <header className="col center plan-selection__hero" style={{ textAlign: 'center', maxWidth: 680, margin: '28px auto 0', gap: 8 }}>
        <span className="eyebrow eyebrow--accent">Choose a plan</span>
        <h1 className="h1">{title || `Pick the plan that fits${user?.name ? `, ${user.name}` : ''}`}</h1>
        <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
          {subtitle || 'You can change or upgrade anytime in Settings → Plan & usage. No card required while testing.'}
        </p>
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
        <div className="bill-plans" style={{ maxWidth: onClose ? 'none' : 1160, width: '100%', margin: '28px auto 0' }}>
          <div className="bill-cycle">
            <div className="bill-cycle__seg" role="radiogroup" aria-label="Billing cycle">
              {[['monthly', 'Monthly'], ['annual', 'Annual']].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={cycle === id}
                  className={'bill-cycle__opt' + (cycle === id ? ' is-on' : '')}
                  onClick={() => setCycle(id)}
                >
                  {label}
                  {id === 'annual' && savePct ? <span className="bill-cycle__save">Save {savePct}%</span> : null}
                </button>
              ))}
            </div>
            {annual && (
              <span className="bill-cycle__note">Annual prepay saves {savePct}% on every tier.</span>
            )}
          </div>

          <div className="bill-plans__row">
            {plans.map((p) => {
              const isCurrent = currentPlan && currentPlan === p.key;
              const overage = p.signal_overage_per_m ? `$${p.signal_overage_per_m} / million` : 'Custom';
              const storeIncl = p.storage_included_gb == null ? 'Unlimited' : `${p.storage_included_gb.toLocaleString()} GB`;
              const storeOver = p.storage_overage_per_gb ? `$${p.storage_overage_per_gb} / GB` : 'No overage charge';
              const supportLine = [p.support, p.sla ? `SLA ${p.sla}` : null].filter(Boolean).join(' · ') || '—';
              return (
                <div
                  key={p.key}
                  className={`bill-plans__card bill-plans__card--${p.key}${p.highlight ? ' is-popular' : ''}${isCurrent ? ' is-current' : ''}`}
                >
                  {p.highlight && <span className="bill-plans__badge">Most popular</span>}
                  {isCurrent && !p.highlight && <span className="bill-plans__badge bill-plans__badge--current">Current plan</span>}

                  <div className="bill-plans__head">
                    <div className="bill-plans__name"><span>{p.name}</span><span className="bill-plans__orbit" aria-hidden="true" /></div>
                    <div className="bill-plans__price">
                      <span className="bill-plans__price-cur">$</span>
                      <span className="bill-plans__price-num">{shownPrice(p).toLocaleString()}</span>
                      <span className="bill-plans__price-unit">/ mo</span>
                    </div>
                    <div className="bill-plans__billed">
                      {annual && p.annual_fee
                        ? <>billed ${p.annual_fee.toLocaleString()} yearly</>
                        : 'billed monthly'}
                    </div>
                    {p.blurb && <p className="bill-plans__blurb">{p.blurb}</p>}
                  </div>

                  <ul className="bill-plans__specs">
                    <li className="bill-plans__spec">
                      <span className="bill-plans__spec-k">Signal overage</span>
                      <span className="bill-plans__spec-v mono">{overage}</span>
                    </li>
                    <li className="bill-plans__spec">
                      <span className="bill-plans__spec-k">Storage included</span>
                      <span className="bill-plans__spec-v mono">{storeIncl}</span>
                    </li>
                    <li className="bill-plans__spec">
                      <span className="bill-plans__spec-k">Storage overage</span>
                      <span className="bill-plans__spec-v mono">{storeOver}</span>
                    </li>
                    <li className="bill-plans__spec">
                      <span className="bill-plans__spec-k">Support</span>
                      <span className="bill-plans__spec-v">{supportLine}</span>
                    </li>
                  </ul>

                  <div className="bill-plans__cta">
                    <Button
                      variant={p.highlight ? 'accent' : 'default'}
                      pill
                      disabled={!!busy || isCurrent}
                      onClick={() => choose(p.key)}
                      style={{ width: '100%', justifyContent: 'center' }}
                    >
                      {isCurrent ? 'Current plan' : busy === p.key ? 'Selecting…' : `Choose ${p.name}`}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bill-plans__foot">
            <p className="bill-plans__disclaimer">
              Payments aren&apos;t wired yet — selecting a plan applies it immediately for testing. Stripe checkout drops in here later.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
