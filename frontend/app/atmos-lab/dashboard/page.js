'use client';
// /atmos-lab/dashboard — ungated preview of the re-skinned Dashboard (Overview) so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL DashboardPage
// inside an AtmosProvider. The dashboard fetches GET /api/dashboard/overview (auth-gated), so
// this route stubs that ONE endpoint with a rich mock payload (fetch passthrough for everything
// else) — the component's own load()/state/effects run exactly as in production.
import React, { useEffect } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import DashboardPage from '../../../components/dashboard/DashboardPage';

const MOCK = {
  user: { name: 'Alberto Diaz' },
  pipelines_live: 6,
  kpis: {
    signals: { value: 1240000, source: 'graph' },
    active_runs: { value: 6 },
    confidence: { value: 0.78, n: 6 },
    escalations: { value: 27 },
    decision_ready: { value: 2, total: 6 },
  },
  throughput: [
    { w: 'W1', processed: 42, baseline: 18 }, { w: 'W2', processed: 48, baseline: 20 },
    { w: 'W3', processed: 40, baseline: 22 }, { w: 'W4', processed: 55, baseline: 19 },
    { w: 'W5', processed: 62, baseline: 24 }, { w: 'W6', processed: 70, baseline: 22 },
    { w: 'W7', processed: 96, baseline: 28 },
  ],
  activity: [
    { id: 'a1', dot: 'success', title: 'Q3 review passed all checks', detail: 'All 12 covenants verified', ts: new Date(Date.now() - 2 * 60000).toISOString() },
    { id: 'a2', dot: 'accent', title: 'Amberline source connected', detail: 'Stripe · 4,912 records synced', ts: new Date(Date.now() - 22 * 60000).toISOString() },
    { id: 'a3', dot: 'warn', title: '3 covenants flagged for review', ts: new Date(Date.now() - 60 * 60000).toISOString() },
    { id: 'a4', dot: 'success', title: '“Expand Mixpanel” crossed 0.80 confidence', ts: new Date(Date.now() - 2 * 3600000).toISOString() },
    { id: 'a5', dot: '', title: 'Vintage 2021 dataset archived', ts: new Date(Date.now() - 4 * 3600000).toISOString() },
  ],
  decision_ready_list: [
    { id: 'i1', name: 'Expand Mixpanel coverage', confidence_pct: 82 },
    { id: 'i2', name: 'Promo-code failure at checkout', confidence_pct: 76 },
    { id: 'i3', name: 'Shipping-delay escalations', confidence_pct: 58 },
  ],
  sources: [
    { slug: 'stripe', name: 'Stripe', status: 'healthy' },
    { slug: 'sentry', name: 'Sentry', status: 'healthy' },
    { slug: 'zendesk', name: 'Zendesk', status: 'healthy' },
    { slug: 'notion', name: 'Notion', status: 'syncing' },
  ],
  time_allocation: [
    { label: 'Validate', pct: 38 }, { label: 'Act', pct: 31 },
    { label: 'Identify', pct: 18 }, { label: 'Decide', pct: 13 },
  ],
};

export default function DashboardPreview() {
  useEffect(() => {
    const real = window.fetch;
    window.fetch = (url, opts) => {
      if (typeof url === 'string' && url.includes('/api/dashboard/overview')) {
        return Promise.resolve(new Response(JSON.stringify(MOCK), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return real(url, opts);
    };
    return () => { window.fetch = real; };
  }, []);

  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <DashboardPage user={{ name: 'Alberto Diaz' }} onNavigate={() => {}} onOpenInitiative={() => {}} />
      </div>
    </AtmosProvider>
  );
}
