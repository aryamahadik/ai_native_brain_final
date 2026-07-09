'use client';

// MemberPermissions — per-user permission override (opened from the Team member list).
// Shows the member's role + seat, then EVERY capability as a toggle seeded from their effective set:
// baseline rights are ON by default (tagged "default") but CAN be switched off for this person to hide
// that section from them; elevated ones their role grants show a "from role" tag. AI can't be enabled
// on a Power seat. Unchecking a role/baseline perm becomes a per-user revoke; checking an extra one a grant.

import { useState, useEffect } from 'react';
import { iamApi } from '@/lib/iamApi';

export default function MemberPermissions({ uid, name, onClose, onSaved }) {
  const [m, setM] = useState(null);
  const [sel, setSel] = useState(new Set());   // the member's effective ELEVATED set (editable)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    iamApi.member(uid).then((d) => {
      if (!live) return;
      setM(d);
      setSel(new Set(d.effective || []));   // every permission the member effectively has (all tiers)
    }).catch((e) => setErr(String(e.message || e)));
    return () => { live = false; };
  }, [uid]);

  const roleSet = new Set(m?.role_perms || []);
  const isAdminRole = m && (m.role === 'owner' || m.role === 'admin');
  const toggle = (k) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const save = async () => {
    const grants = [...sel].filter((k) => !roleSet.has(k));     // on beyond what the role gives
    const revokes = [...roleSet].filter((k) => !sel.has(k));    // a role-given perm turned off for this person
    setBusy(true); setErr('');
    try { await iamApi.setMemberPerms(uid, grants, revokes); onSaved?.(); onClose(); }
    catch (e) { setErr(String(e.message || e)); setBusy(false); }
  };

  return (
    <div className="mp-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mp-modal">
        <header className="mp-head">
          <div>
            <div className="mp-title">Permissions · {name || 'member'}</div>
            {m && <div className="mp-sub">Role <b>{m.role}</b> · <b>{m.seat === 'chat' ? 'Max seat' : 'Power seat'}</b></div>}
          </div>
          <button className="mp-x" onClick={onClose}>×</button>
        </header>

        {!m && <div className="mp-body">{err ? `Couldn't load — ${err}` : 'Loading…'}</div>}
        {m && m.is_owner && <div className="mp-body">The owner (workspace creator) has every permission and can't be overridden.</div>}

        {m && !m.is_owner && (
          <>
            <div className="mp-body">
              <div className="pe-baseline" style={{ marginBottom: 12 }}>
                <b>Automatic:</b> basic view/use rights for every member{m.seat === 'chat' ? ', plus AI (Max seat)' : ' — no AI on a Power seat'}.
                Toggle the <b>elevated</b> capabilities below just for <b>{name}</b>. A <span className="mp-fromrole">from role</span> tag
                means their role already grants it (turning it off revokes it for this person only).
              </div>
              {err && <div className="pe-err">{err}</div>}
              <div className="mp-grid">
                {(m.catalog || []).map((grp) => (
                  <div key={grp.section} className="mp-sec">
                    <div className="mp-sec-name">{grp.section}</div>
                    {grp.permissions.map((p) => {
                      const isAI = p.tier === 'ai';
                      const aiBlocked = isAI && m.seat !== 'chat' && !isAdminRole;   // can't give AI to a Power seat
                      const on = sel.has(p.key);
                      const fromRole = roleSet.has(p.key);
                      return (
                        <label key={p.key} className={`pe-perm${on ? ' is-on' : ''}${aiBlocked ? ' is-lock' : ''}`}>
                          <input type="checkbox" checked={on} disabled={aiBlocked} onChange={() => toggle(p.key)} />
                          <span className="pe-check" />
                          <span className="pe-perm-label">{p.label}
                            {isAI && <span className="pe-ai">⚡ Max seat</span>}
                            {p.tier === 'baseline' && <span className="pe-base">default</span>}
                            {fromRole && <span className="mp-fromrole">from role</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
            <footer className="mp-foot">
              <button className="pe-btn pe-btn--ghost" onClick={onClose}>Cancel</button>
              <button className="pe-btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save permissions'}</button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
