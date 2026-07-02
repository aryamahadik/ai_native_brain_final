'use client';
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ActivityLog from '../../../components/activity/ActivityLog';

export default function ActivityPreview() {
  return (
    <AtmosProvider>
      <div >
        <ActivityLog />
      </div>
    </AtmosProvider>
  );
}
