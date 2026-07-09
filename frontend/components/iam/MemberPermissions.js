'use client';

// MemberPermissions — the per-user permission editor (opened from a Team member row).
// NO roles: every capability is a toggle seeded from THIS member's assigned set. Baseline rights show a
// "default" tag (on by default) but can be switched off to hide that section for this person; AI shows a
// Max-seat tag and can't be enabled on a Power seat. Saving writes the member's FULL explicit set.

import { useState, useEffect } from 'react';
import { iamApi } from '@/lib/iamApi';

export default function MemberPermissions({ uid, name, onClose, onSaved }) {
  const [m, setM] = useState(null);
  const [sel, setSel] = useState(new Set());   // the member's assigned permission set (editable)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    iamApi.member(uid).then((d) => {
      if (!live) return;
      setM(d);
      setSel(new Set(d.permissions || []));   // the assigned toggle states (owner → all)
    }).catch((e) => setErr(String(e.message || e)));
    return () => { live = false; };
  }, [uid]);

  const toggle = (k) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const setSection = (keys, on) => setSel((s) => {
    const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n;
  });

  const save = async () => {
    setBusy(true); setErr('');
    try { await iamApi.setMemberPerms(uid, [...sel]); onSaved?.(); onClose(); }
    catch (e) { setErr(String(e.message || e)); setBusy(false); }
  };

  return (
    <div className="mp-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mp-modal">
        <header className="mp-head">
          <div>
            <div className="mp-title">Permissions · {name || 'member'}</div>
            {m && <div className="mp-sub"><b>{m.seat === 'chat' ? 'Max seat' : 'Power seat'}</b> · turn any capability on or off for this person</div>}
          </div>
          <button className="mp-x" onClick={onClose}>×</button>
        </header>

        {!m && <div className="mp-body">{err ? `Couldn't load — ${err}` : 'Loading…'}</div>}
        {m && m.is_owner && <div className="mp-body">The owner (workspace creator) has every permission and can't be changed.</div>}

        {m && !m.is_owner && (
          <>
            <div className="mp-body">
              <div className="pe-baseline" style={{ marginBottom: 12 }}>
                Toggle exactly what <b>{name}</b> can do. <span className="pe-base">default</span> rights are on by
                default — turn any off to hide that section from them. ⚡ AI works only on a Max seat
                {m.seat === 'chat' ? '.' : ' — inert on this Power seat.'}
              </div>
              {err && <div className="pe-err">{err}</div>}
              <div className="mp-grid">
                {(m.catalog || []).map((grp) => {
                  const keys = grp.permissions.map((p) => p.key);
                  const allOn = keys.every((k) => sel.has(k));
                  return (
                    <div key={grp.section} className="mp-sec">
                      <div className="mp-sec-name" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{grp.section}</span>
                        <button type="button" className="link" style={{ fontSize: '11px', fontWeight: 600 }}
                          onClick={() => setSection(keys, !allOn)}>{allOn ? 'Disable all' : 'Enable all'}</button>
                      </div>
                      {grp.permissions.map((p) => {
                        const isAI = p.tier === 'ai';
                        const lock = (isAI && m.seat !== 'chat') || p.protected;   // AI on a Power seat, or an own-account right
                        const on = sel.has(p.key) || p.protected;
                        return (
                          <label key={p.key} className={`pe-perm${on ? ' is-on' : ''}${lock ? ' is-lock' : ''}`}
                            title={p.protected ? 'Always available — a member can always reach their own account & sign out' : undefined}>
                            <input type="checkbox" checked={on} disabled={lock} onChange={() => toggle(p.key)} />
                            <span className="pe-check" />
                            <span className="pe-perm-label">{p.label}
                              {isAI && <span className="pe-ai">⚡ Max seat</span>}
                              {p.protected && <span className="pe-base">always on</span>}
                              {p.tier === 'baseline' && !p.protected && <span className="pe-base">default</span>}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  );
                })}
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
