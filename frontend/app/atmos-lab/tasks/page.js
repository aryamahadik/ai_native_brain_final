'use client';
// /atmos-lab/tasks — ungated preview of the re-skinned My-tasks screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL
// MyTasksPage inside an AtmosProvider (for the atmos filter Menu popovers). It
// fetches from GET /api/act/mine (unauthed → empty/error state, which is itself a
// re-skinned surface); onOpenTask is a no-op toast in the lab.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import MyTasksPage from '../../../components/tasks/MyTasksPage';

export default function TasksPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'auto', background: 'var(--ground)' }}>
        <MyTasksPage onOpenTask={(iid, taskId) => { /* eslint-disable-next-line no-console */ console.log('open task', iid, taskId); }} />
      </div>
    </AtmosProvider>
  );
}
