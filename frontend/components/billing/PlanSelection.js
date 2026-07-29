'use client';

import { useEffect, useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { Button } from '@/components/atmos-ui';
import billingApi from '@/lib/billingApi';
import { PRICING_VISIBLE, PRICE_SOON } from '@/lib/pricing';
import './billing.css';

// Post-login plan picker (the gate shown when an account hasn't chosen a plan). MOCK checkout — no
// Stripe yet: selecting a plan just assigns it and returns the refreshed session payload, which the
// app root applies to move on to workspace onboarding.


// The watercolour art behind each card, lifted from the marketing site so the product and the site
// show the SAME cards (vernais_website/public/assets/card-bg → frontend/public/assets/plan-art).
const PLAN_ART = {
  starter: '/assets/plan-art/starter.jpg',
  growth: '/assets/plan-art/growth.jpg',
  build: '/assets/plan-art/build.jpg',
  enterprise: '/assets/plan-art/enterprise.jpg',
};

/* The site's cards sell on capability, not on a spec table, so the bullets are composed from the
   plan's REAL numbers rather than restated as marketing copy — the two can then never disagree. */
function planBullets(p) {
  const n = (v) => (v == null ? null : v.toLocaleString());
  const out = [];
  // The included CAPACITY is the plan's real shape and stays visible; only the overage RATE is a
  // price, so it is the only part the flag removes.
  const overage = (clause) => (PRICING_VISIBLE ? clause : '');
  out.push(p.max_seats == null ? 'Unlimited seats' : `${p.max_seats === 1 ? '1 seat' : `Up to ${n(p.max_seats)} seats`}`);
  if (p.signals_per_day != null) {
    out.push(`${n(p.signals_per_day)} signals/day${p.signal_overage_per_m ? overage(` · $${p.signal_overage_per_m}/M overage`) : ''}`);
  } else {
    out.push('Signal volume set in your contract');
  }
  out.push(p.storage_included_gb == null
    ? 'Unlimited storage'
    : `${n(p.storage_included_gb)} GB storage${p.storage_overage_per_gb ? overage(` · $${p.storage_overage_per_gb}/GB overage`) : overage(' · no overage charge')}`);
  if (p.sla) out.push(`${p.sla} SLA`);
  if (p.support) out.push(p.support);
  if (p.sso) out.push('SSO / SCIM');
  return out;
}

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
          {/* Monthly ↔ annual only ever changes which PRICE is shown, so with prices hidden it is a
              control that visibly does nothing. Hide the whole strip (the "Save N%" chips are a
              discount, i.e. pricing too) rather than leave a dead toggle. */}
          {PRICING_VISIBLE && (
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
          )}

          <div className="vp-plans__grid">
            {plans.map((p) => {
              const isCurrent = currentPlan && currentPlan === p.key;
              const art = PLAN_ART[p.key] || PLAN_ART.starter;
              const price = shownPrice(p);
              const bullets = planBullets(p);
              return (
                <div
                  key={p.key}
                  className={`vp-cell${p.highlight ? ' is-featured' : ''}${isCurrent ? ' is-current' : ''}`}
                  style={{ '--vp-art': `url('${art}')` }}
                >
                  <article className="vp-tier">
                    {p.highlight && <span className="vp-ribbon">Most popular</span>}
                    {isCurrent && !p.highlight && <span className="vp-ribbon vp-ribbon--current">Current plan</span>}

                    <div className="vp-tier__top">
                      <span className="vp-tier__name">{p.name}</span>
                      {PRICING_VISIBLE ? (
                        <>
                          <div className="vp-price">
                            <span className="vp-price__cur">$</span>
                            <span className="vp-price__fig">{price.toLocaleString()}</span>
                            <span className="vp-price__unit">/ mo</span>
                          </div>
                          <p className="vp-price__note">
                            {annual && p.annual_fee
                              ? <>billed ${p.annual_fee.toLocaleString()} yearly · save {savePct}%</>
                              : 'billed monthly'}
                          </p>
                        </>
                      ) : (
                        <div className="vp-price">
                          <span className="vp-price__soon">{PRICE_SOON}</span>
                        </div>
                      )}
                      {p.blurb && <p className="vp-tier__tag">{p.blurb}</p>}
                    </div>

                    <ul className="vp-tier__list">
                      {bullets.map((b, i) => (
                        <li key={i}><span className="vp-mark" aria-hidden="true" /><span>{b}</span></li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      className={`vp-cta${p.highlight ? ' vp-cta--solid' : ''}`}
                      disabled={!!busy || isCurrent}
                      onClick={() => choose(p.key)}
                    >
                      {isCurrent ? 'Current plan' : busy === p.key ? 'Selecting…' : `Choose ${p.name}`}
                    </button>
                  </article>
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
