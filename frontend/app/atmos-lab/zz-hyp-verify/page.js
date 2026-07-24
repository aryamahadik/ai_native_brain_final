'use client';
/* TEMPORARY verification harness — mounts the REAL HypothesesView with stubbed API responses so
   the Validate list + hypothesis detail can be rendered/screenshotted without a session.
   DELETE THIS FILE after verifying. */
import React, { useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import HypothesesView from '../../../components/initiatives/HypothesesView';
// initiatives.css is imported by InitiativesPage.js (not by HypothesesView), so mounting the view
// directly would render it UNSTYLED — and a check like "the hero accent bar is gone" would pass for
// the wrong reason. Import it here so the harness tests the real cascade.
import '../../../components/initiatives/initiatives.css';

const HYPS = {
  hypotheses: [
    {
      id: 'h1', human_id: 'IN-6-H3', statement:
        'Promo-code validation regressed in v2.2.1, so checkouts with a code fail at payment.',
      confidence_pct: 65, band: 'medium', status: 'leading', anchored: true,
      origin: 'investigation',
      mechanism: 'v2.2.1 deploy → PromoValidationError → checkout abandoned',
      causal_chain: ['Cart fix shipped in v2.2.1', 'Promo validator rejects valid codes', 'Checkout fails'],
      tags: ['checkout', 'promo'],
      evidence_count: 22, counter_count: 0,
      investigation_evidence_for: [
        { ref: 'F1', claim: 'Sentry PromoValidationError spiked 56x after the v2.2.1 deploy.',
          label: 'PromoValidationError spike', integration: 'sentry', integration_slug: 'sentry',
          stream: 'issues', time: '2026-07-20T10:00:00', confidence: 0.92, node_id: 'kg_1',
          source: 'telemetry', type_label: 'error' },
        { ref: 'F2', claim: 'Stripe failed charges rose in the same window.',
          label: 'Failed charges up 31%', integration: 'stripe', integration_slug: 'stripe',
          stream: 'charges', time: '2026-07-20T11:00:00', confidence: 0.81, node_id: 'kg_2' },
        { ref: 'F3', claim: 'Mixpanel Checkout Failed events doubled.',
          label: 'Checkout Failed doubled', integration: 'mixpanel', integration_slug: 'mixpanel',
          stream: 'events', time: '2026-07-20T12:00:00', confidence: 0.77, node_id: 'kg_3' },
      ],
      investigation_evidence_against: [],
      post_evidence_for: [], post_evidence_against: [], post_solution_proposals: [],
    },
    {
      id: 'h2', human_id: 'IN-6-H1', statement:
        'Shipping-estimate latency pushes users out of the cart before payment.',
      confidence_pct: 41, band: 'low', status: 'possible',
      evidence_count: 6, counter_count: 2, tags: ['shipping'],
      investigation_evidence_for: [], investigation_evidence_against: [],
      post_evidence_for: [], post_evidence_against: [], post_solution_proposals: [],
    },
    {
      id: 'h3', human_id: 'IN-6-H2', statement:
        'A payment-provider outage explains the drop.',
      confidence_pct: 18, band: 'low', status: 'unlikely', provisional: true,
      evidence_count: 1, counter_count: 4,
      investigation_evidence_for: [], investigation_evidence_against: [],
      post_evidence_for: [], post_evidence_against: [], post_solution_proposals: [],
    },
  ],
  validate: {
    confidence: {
      threshold: 0.7,
      factors: [
        { key: 'evidence_volume', label: 'Evidence volume', score: 8, max: 10 },
        { key: 'source_diversity', label: 'Source diversity', score: 6, max: 10 },
        { key: 'grounding_strength', label: 'Grounding strength', score: 7, max: 10 },
      ],
    },
  },
  intro: { threshold: 0.7 },
};

const EVID = { correlations: [], files: [], signals: [] };

export default function ZZHypVerify() {
  const [ready, setReady] = useState(false);
  React.useEffect(() => {
    const real = window.fetch;
    window.fetch = async (url, opts) => {
      const u = String(url && url.url ? url.url : url);
      if (u.includes('/hypotheses')) return new Response(JSON.stringify(HYPS), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/evidence')) return new Response(JSON.stringify(EVID), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/api/graph/node/')) return new Response(JSON.stringify({ ok: false }), { status: 404 });
      if (u.includes('/api/')) return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return real(url, opts);
    };
    setReady(true);
    return () => { window.fetch = real; };
  }, []);
  if (!ready) return null;
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="initiatives" data-collapsed="0">
        <main className="main">
          <div className="topbar"><div className="crumb">Validate</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
            <div className="view__pad">
              {/* `validate` reaches HypDetail via the DATA prop (data?.validate), not the
                  hypotheses response — that is what feeds the CONFIDENCE FACTORS rail card. */}
              <HypothesesView iid="IN-6" data={{ clusters: [], validate: HYPS.validate }} canEdit search="" />
            </div>
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
