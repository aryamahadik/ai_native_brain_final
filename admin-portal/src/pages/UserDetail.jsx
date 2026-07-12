import React from 'react'
import UserDrawer from './UserDrawer.jsx'

// Full-page account record used by the control-center navigation. The historical component name
// remains because it also powers an unreachable legacy surface, but this route deliberately uses
// no Drawer/scrim: account work is a page, with a real back trail.
export default function UserDetail({ userId, can, toast, onBack, backLabel, onNavigate, onReload }) {
  if (!userId) return null
  return <UserDrawer id={userId} can={can} toast={toast} fullPage onBack={onBack} backLabel={backLabel}
    onChanged={onReload} onOpenUser={(id) => onNavigate?.('user-detail', { id })} />
}
