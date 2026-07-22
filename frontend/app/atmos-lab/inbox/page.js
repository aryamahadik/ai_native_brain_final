'use client';
// /atmos-lab/inbox — ungated preview of the re-skinned Inbox screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL InboxPage
// inside an AtmosProvider; a small window.fetch shim answers /api/inbox with mock
// notifications covering every kind (meeting/mention/signal/decision/task/launch/
// integration/digest) so all the reading-pane hero templates are exercised.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import InboxPage from '../../../components/inbox/InboxPage';

const MOCK_ITEMS = [
  {
    id: 'n1', kind: 'signal', read: false, title: 'Promo-code failures crossed the decision bar',
    body: 'PromoValidationError spiking on checkout since v2.2.1', created_at: new Date(Date.now() - 6 * 60000).toISOString(),
    actor: { name: 'Vernais' },
    meta: { conf: 0.82, threshold: 0.7, solution: 'Roll back v2.2.1 promo validation', ready: true, initiative: 'IN-14', initiative_name: 'Checkout promo failures', tags: ['checkout', 'v2.2.1', 'stripe'] },
  },
  {
    id: 'n2', kind: 'decision', read: false, title: 'Recommended: patch promo validator',
    body: 'A candidate cleared the confidence bar', created_at: new Date(Date.now() - 22 * 60000).toISOString(),
    actor: { name: 'Vernais' },
    meta: { conf: 0.78, options: 3, solution: 'Patch PromoValidationError guard in v2.2.2', initiative: 'IN-14', initiative_name: 'Checkout promo failures' },
  },
  {
    id: 'n3', kind: 'meeting', read: false, title: 'Checkout incident sync — summary ready',
    body: 'Captured 4 action items and 2 decisions', created_at: new Date(Date.now() - 55 * 60000).toISOString(),
    actor: { name: 'Priya Rao' }, meeting_id: 'm-88', meeting: { title: 'Checkout incident sync' },
    meta: {
      dur: '32m', actions: 4, signals: 2, decisions: 2, page_id: 'p-1', initiative: 'IN-14', initiative_name: 'Checkout promo failures',
      action_items: [
        { t: 'Roll back v2.2.1 in staging', who: 'a1', routed: true },
        { t: 'Notify affected merchants', who: 'a2', routed: false },
        { t: 'Add promo-code regression test', who: 'a3', routed: true },
      ],
    },
  },
  {
    id: 'n4', kind: 'mention', read: false, title: 'Sam mentioned you in #eng-checkout',
    body: '@you can you confirm the rollback window?', created_at: new Date(Date.now() - 90 * 60000).toISOString(),
    actor: { name: 'Sam Okafor', id: 'u-sam' },
    meta: { thread: 'eng-checkout', quote: '@you can you confirm the rollback window before we page on-call?', scope: 'channel', parent_id: 'msg-1', tags: ['livechat'] },
  },
  {
    id: 'n5', kind: 'task', read: true, title: 'AT-355 is at risk',
    body: 'Scheduled finish is past the committed date', created_at: new Date(Date.now() - 3 * 3600000).toISOString(),
    actor: { name: 'Vernais' },
    meta: { atrisk: true, status: 'In Progress', assignee: 'Dana Lee', due: 'Jul 3', blocker: { code: 'AT-352', name: 'Awaiting staging deploy' }, initiative: 'IN-14' },
  },
  {
    id: 'n6', kind: 'launch', read: true, title: 'Promo-validation fix is improving conversion',
    body: 'Post-ship metric trending up', created_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    actor: { name: 'Vernais' },
    meta: { good: true, metric: 'Checkout success rate', delta: '+6.4%', series: [58, 60, 61, 63, 65], initiative: 'IN-14', initiative_name: 'Checkout promo failures' },
  },
  {
    id: 'n7', kind: 'integration', read: true, title: 'Datadog disconnected',
    body: 'Token expired 2h ago — metrics stalled', created_at: new Date(Date.now() - 8 * 3600000).toISOString(),
    actor: { name: 'Vernais' },
    meta: { status: 'error', tool: 'Datadog', detail: 'Re-authenticate to resume the metrics stream.', tags: ['monitoring'] },
  },
  {
    id: 'n8', kind: 'digest', read: true, title: 'Since you were away',
    body: 'A quick roundup of what changed', created_at: new Date(Date.now() - 20 * 3600000).toISOString(),
    actor: { name: 'Vernais' },
    meta: {
      stats: [
        { n: 12, label: 'New signals across initiatives', accent: true, route: '#/inbox' },
        { n: 4, label: 'Decisions awaiting approval', route: '#/inbox' },
        { n: 7, label: 'Act tasks moved to Done', route: '#/tasks' },
      ],
    },
  },
];

export default function InboxPreview() {
  const patchedRef = React.useRef(false);
  if (typeof window !== 'undefined' && !patchedRef.current) {
    patchedRef.current = true;
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/inbox') && !/\/(read|unread|archive|delete)/.test(url)) {
        return Promise.resolve(new Response(JSON.stringify({ items: MOCK_ITEMS, unread: MOCK_ITEMS.filter((i) => !i.read).length }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url.includes('/api/inbox/')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return orig(input, init);
    };
  }
  return (
    <AtmosProvider>
      {/* Mounted inside the REAL shell chrome (.app > .main > .view) — Inbox is a full-height
          split workspace whose layout depends on it, and it renders no breadcrumb bar now, so
          the height it claims has to be checked against the actual card. */}
      <div className="app atmos-app" data-route="inbox" data-collapsed="0">
        <main className="main">
          <div className="topbar"><div className="crumb">Inbox</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
        <InboxPage
          onOpenInitiative={() => {}}
          onOpenCalendar={() => {}}
          onOpenLiveChat={() => {}}
          onNavigate={() => {}}
        />
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
