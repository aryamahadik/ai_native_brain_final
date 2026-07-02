'use client';
// /atmos-lab/launches — ungated preview of the re-skinned Launches screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL LaunchesPage
// inside an AtmosProvider. Because LaunchesPage fetches `/api/launches` (auth + workspace),
// this route installs a one-time window.fetch shim that returns realistic mock launch data
// for that endpoint only — every other request passes through. The component itself is
// UNCHANGED; the shim just feeds it a rich dataset so the full grid + candidate strip render.
import React, { useEffect, useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import LaunchesPage from '../../../components/launches/LaunchesPage';

const MOCK = {
  ok: true,
  initiative_count: 5,
  counts: { all: 4, improving: 2, regressing: 1, awaiting: 1, candidates: 2 },
  by_owner: [
    { key: 'u1', name: 'Priya Nair', avatar: 'a7', count: 2 },
    { key: 'u2', name: 'Marcus Lee', avatar: 'a12', count: 2 },
    { key: 'u3', name: 'Dana Ortiz', avatar: 'a3', count: 2 },
  ],
  by_impact: [
    { key: 'high', label: 'High', count: 3 },
    { key: 'medium', label: 'Medium', count: 2 },
    { key: 'low', label: 'Low', count: 1 },
  ],
  by_product: [
    { name: 'Checkout', count: 3 },
    { name: 'Growth', count: 2 },
    { name: 'Billing', count: 1 },
  ],
  metrics: [
    {
      initiative_id: 'IN-14', human_id: 'IN-14', initiative_name: 'Promo-code validation fix',
      product_name: 'Checkout', impact: 'high', owner: { id: 'u1', name: 'Priya Nair', avatar: 'a7' },
      label: 'Checkout success rate', metric_type: 'rate', direction: 'up', window_label: 'last 14 days',
      tracked: true, status: 'tracking', good: true, reading_count: 4,
      series: [42, 51, 58, 65.1], baseline: '42%', current: '65.1%', delta: '+23.1pp',
      points: [
        { label: 'baseline', value: 42, display: '42%' },
        { label: 'reading 2', value: 51, display: '51%' },
        { label: 'reading 3', value: 58, display: '58%' },
        { label: 'latest', value: 65.1, display: '65.1%' },
      ],
      can_lock: false, can_read: true, shipped_at: '2026-06-24',
    },
    {
      initiative_id: 'IN-9', human_id: 'IN-9', initiative_name: 'Trial-to-paid onboarding nudge',
      product_name: 'Growth', impact: 'medium', owner: { id: 'u2', name: 'Marcus Lee', avatar: 'a12' },
      label: 'Trial → paid conversion', metric_type: 'rate', direction: 'up', window_label: 'last 30 days',
      tracked: true, status: 'shipped', good: true, reading_count: 3,
      series: [8.2, 9.4, 11.7], baseline: '8.2%', current: '11.7%', delta: '+3.5pp',
      points: [
        { label: 'baseline', value: 8.2, display: '8.2%' },
        { label: 'reading 2', value: 9.4, display: '9.4%' },
        { label: 'latest', value: 11.7, display: '11.7%' },
      ],
      can_lock: false, can_read: true, shipped_at: '2026-06-18',
    },
    {
      initiative_id: 'IN-21', human_id: 'IN-21', initiative_name: 'Retry logic for failed charges',
      product_name: 'Billing', impact: 'high', owner: { id: 'u3', name: 'Dana Ortiz', avatar: 'a3' },
      label: 'Failed-charge recovery rate', metric_type: 'rate', direction: 'up', window_label: 'last 14 days',
      tracked: true, status: 'rolled_back', good: false, reading_count: 3,
      series: [31, 27, 22], baseline: '31%', current: '22%', delta: '−9pp',
      points: [
        { label: 'baseline', value: 31, display: '31%' },
        { label: 'reading 2', value: 27, display: '27%' },
        { label: 'latest', value: 22, display: '22%' },
      ],
      can_lock: false, can_read: true, shipped_at: '2026-06-20',
    },
    {
      initiative_id: 'IN-30', human_id: 'IN-30', initiative_name: 'Cart abandonment email',
      product_name: 'Checkout', impact: 'medium', owner: { id: 'u1', name: 'Priya Nair', avatar: 'a7' },
      label: 'Recovered cart revenue', metric_type: 'money', direction: 'up', window_label: 'awaiting first reading',
      tracked: true, status: 'awaiting', good: null, reading_count: 1,
      series: [12400], baseline: '$12.4K', current: '$12.4K', delta: '—',
      points: [{ label: 'baseline', value: 12400, display: '$12.4K' }],
      can_lock: false, can_read: true, shipped_at: '2026-06-28',
    },
  ],
  candidates: [
    {
      initiative_id: 'IN-33', human_id: 'IN-33', initiative_name: 'Guest checkout streamline',
      product_name: 'Checkout', impact: 'high', owner: { id: 'u2', name: 'Marcus Lee', avatar: 'a12' },
      label: 'Guest checkout completion', metric_type: 'rate', direction: 'up', window_label: 'derived, not locked',
      tracked: false, status: 'candidate', good: null, reading_count: 0,
      series: [54], baseline: '54%', current: '54%', delta: 'baseline',
      points: [{ label: 'baseline', value: 54, display: '54%' }],
      can_lock: true, can_read: false, shipped_at: '',
    },
    {
      initiative_id: 'IN-41', human_id: 'IN-41', initiative_name: 'Referral incentive tier',
      product_name: 'Growth', impact: 'low', owner: { id: 'u3', name: 'Dana Ortiz', avatar: 'a3' },
      label: 'Referral activation rate', metric_type: 'rate', direction: 'up', window_label: 'derived, not locked',
      tracked: false, status: 'candidate', good: null, reading_count: 0,
      series: [6.1], baseline: '6.1%', current: '6.1%', delta: 'baseline',
      points: [{ label: 'baseline', value: 6.1, display: '6.1%' }],
      can_lock: true, can_read: false, shipped_at: '',
    },
  ],
};

function useLaunchesMock() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const orig = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/launches')) {
        return Promise.resolve(new Response(JSON.stringify(MOCK), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return orig(input, init);
    };
    setReady(true);
    return () => { window.fetch = orig; };
  }, []);
  return ready;
}

export default function LaunchesPreview() {
  const ready = useLaunchesMock();
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        {ready && <LaunchesPage onOpenInitiative={() => {}} />}
      </div>
    </AtmosProvider>
  );
}
