'use client';
/* /atmos-lab/act-card — renders the REAL ActBoardCard (components/act/BoardView.js) with
   realistic tasks, inside the real .kanban.act-kanban chrome, to verify the initiative Act
   board card carries the task DEFINITION (description snippet) exactly like My tasks. */
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import { ActBoardCard } from '../../../components/act/BoardView';
import '../../../components/initiatives/initiatives.css';

const TASKS = [
  {
    id: 't1', human_id: 'IN-5-T1', flow: 'tech', kind: 'task', status: 'in_progress',
    title: 'Identify the faulty promo-code validation function introduced in v2.2.1v',
    description: 'Locate the specific code change (e.g., the function throwing PromoValidationError) in the v2.2.1v diff, confirm the faulty condition with unit tests, and prepare a rollback branch for canary rollout.',
    labels: ['quality'], priority: 'high', dev_hours: 12, sched: { ends_at: '2026-07-14' },
    assignee: { id: 'u1', name: 'Platform Admin' },
  },
  {
    id: 't2', human_id: 'IN-5-T12', flow: 'tech', kind: 'subbug', status: 'todo',
    title: 'Promo code',
    description: 'Auto-filed from Sentry: PromoValidationError firing on checkout for valid codes since the v2.2.1v deploy — 7,267 events across 150 users.',
    labels: ['quality'], priority: 'high', dev_hours: 8, sched: { ends_at: '2026-07-15' },
  },
  {
    id: 't3', human_id: 'IN-5-T13', flow: 'tech', kind: 'task', status: 'todo',
    title: 'gggs', description: '', labels: ['quality'], priority: 'high', dev_hours: 8,
    sched: { ends_at: '2026-07-16' },
  },
];

export default function ActCardPreview() {
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="initiatives" data-collapsed="0">
        <main className="main">
          <div className="view">
            <div className="view__pad view__pad--wide atmos-ui iv-page">
              <h1 style={{ marginBottom: 20 }}>Act board card</h1>
              <div className="eyebrow" style={{ marginBottom: 10 }}>THE REAL ActBoardCard · inside the real initiative context chain</div>
              {/* the EXACT class chain the initiative Act board renders under */}
              <div className="iv-detail-body">
                <div className="actx iv-actx">
                  <div className="actx-body">
                    <div className="kanban act-kanban" style={{ display: 'flex' }}>
                      <div className="kcol act-kcol" style={{ display: 'flex', flexDirection: 'column' }}>
                        {TASKS.map((t) => (
                          <ActBoardCard key={t.id} t={t} tree={TASKS} onOpen={() => {}}
                            draggable={false} dragging={false} onMoveMenu={() => {}} />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
