'use client';

// PermissionEditor — the Admin's Roles & Permissions control center (redesigned).
// Left: role rail (system + custom roles). Right: section-grouped permission grid for the selected
// role, with AI (⚡ Max-seat) badges + the seat-ceiling explainer. The Admin can create CUSTOM named
// roles, override system roles, and delete custom roles. Owner is immutable (all, locked).
// The backend applies the seat ceiling at evaluation — an AI permission granted here is inert for a
// Power-seat member; the grid shows that with the ⚡ badge.

import { useState, useEffect, useMemo, useCallback } from 'react';
import { iamApi } from '@/lib/iamApi';

const ROLE_COLORS = {
  owner: '#c96442', admin: '#5b6ee1', manager: '#0e8a9b', engineer: '#2f9e6b', viewer: '#8a8478',
};
const ROLE_DESC = {
  owner: 'The workspace creator. Always Max seat. Every permission (incl. billing). Immutable.',
  admin: 'Delegated admin — runs the workspace. Max seat. Everything except billing.',
  manager: 'Leads the work — products, initiatives, launches, and invites.',
  engineer: 'Builds with the data — integrations, investigations, product work.',
  viewer: 'Read-only across the workspace.',
};

export default function PermissionEditor() {
  const [data, setData] = useState(null);       // { catalog, matrix, seats, system_roles, custom_roles }
  const [sel, setSel] = useState('admin');
  const [draft, setDraft] = useState(null);     // Set of perm keys for the selected role (editable)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await iamApi.roles();
      setData(d);
      return d;
    } catch (e) { setErr(String(e.message || e)); return null; }
  }, []);

  useEffect(() => { load(); }, [load]);

  // load the selected role's permissions into the editable draft
  useEffect(() => {
    if (!data) return;
    setDraft(new Set(data.matrix[sel] || []));
    setSaved(false);
  }, [data, sel]);

  const roles = useMemo(() => {
    if (!data) return [];
    const sys = (data.system_roles || []).map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), color: ROLE_COLORS[k] || '#7a7a7a', custom: false }));
    const cust = (data.custom_roles || []).map((r) => ({ key: r.key, label: r.label || r.key, color: r.color || '#7a7a7a', custom: true }));
    return [...sys, ...cust];
  }, [data]);

  const isOwner = sel === 'owner';
  const selMeta = roles.find((r) => r.key === sel);
  const dirty = useMemo(() => {
    if (!data || !draft) return false;
    const orig = new Set(data.matrix[sel] || []);
    if (orig.size !== draft.size) return true;
    for (const k of draft) if (!orig.has(k)) return true;
    return false;
  }, [data, draft, sel]);

  const toggle = (key) => {
    if (isOwner) return;
    setDraft((d) => { const n = new Set(d); n.has(key) ? n.delete(key) : n.add(key); return n; });
    setSaved(false);
  };
  const toggleSection = (perms, on) => {
    if (isOwner) return;
    setDraft((d) => { const n = new Set(d); perms.forEach((p) => on ? n.add(p.key) : n.delete(p.key)); return n; });
    setSaved(false);
  };

  const save = async () => {
    if (isOwner || !dirty) return;
    setBusy(true); setErr('');
    try {
      await iamApi.upsertRole(sel, [...draft], selMeta?.label);
      await load();
      // a role's permissions changed — refresh the caller's own nav/controls if they hold that role
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed'));
      setSaved(true); setTimeout(() => setSaved(false), 2200);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  const createRole = async () => {
    const key = newName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!key) return;
    setBusy(true); setErr('');
    try {
      // start a new role from the normal-member defaults (all baseline + AI); the admin then customizes.
      const base = (data.catalog || []).flatMap((g) => g.permissions.filter((p) => p.tier !== 'elevated').map((p) => p.key));
      await iamApi.upsertRole(key, base, newName.trim());
      const d = await load();
      if (d) setSel(key);
      setCreating(false); setNewName('');
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  const removeRole = async () => {
    if (!selMeta?.custom) return;
    setBusy(true); setErr('');
    try { await iamApi.deleteRole(sel); const d = await load(); if (d) setSel('admin'); }
    catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  if (!data) return <div className="pe-loading">{err ? `Couldn't load permissions — ${err}` : 'Loading roles & permissions…'}</div>;

  return (
    <div className="pe2">
      {/* role selector bar + actions */}
      <div className="pe2-bar">
        <div className="pe2-roles">
          {roles.map((r) => (
            <button key={r.key} className={`pe2-tab${sel === r.key && !creating ? ' is-sel' : ''}`} onClick={() => { setSel(r.key); setCreating(false); setNewName(''); }}>
              <span className="pe-dot" style={{ background: r.color }} />
              <span>{r.label}</span>
              {r.key === 'owner' && <span className="pe2-mini">owner</span>}
              {r.custom && <span className="pe2-mini">custom</span>}
            </button>
          ))}
          {creating ? (
            <span className="pe2-newin">
              <input autoFocus className="pe-new-input" placeholder="New role name…" value={newName}
                     onChange={(e) => setNewName(e.target.value)}
                     onKeyDown={(e) => { if (e.key === 'Enter') createRole(); if (e.key === 'Escape') { setCreating(false); setNewName(''); } }} />
              <button className="pe-btn" disabled={!newName.trim() || busy} onClick={createRole}>Create</button>
              <button className="pe-btn pe-btn--ghost" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
            </span>
          ) : (
            <button className="pe2-tab pe2-tab--new" onClick={() => setCreating(true)}>+ New role</button>
          )}
        </div>
        <div className="pe2-actions">
          {selMeta?.custom && <button className="pe-btn pe-btn--danger" disabled={busy} onClick={removeRole}>Delete role</button>}
          {!isOwner && <button className="pe-btn" disabled={!dirty || busy} onClick={save}>{saved ? '✓ Saved' : busy ? 'Saving…' : 'Save changes'}</button>}
        </div>
      </div>

      {creating ? (
        <div className="pe2-creating">
          <div className="pe2-creating-t">Create a new role</div>
          <div className="pe2-creating-d">Type a name above and hit <b>Create</b>. It starts from the standard member permissions — you can then fully customize its toggles.</div>
        </div>
      ) : (<>
      <p className="pe2-desc">{ROLE_DESC[sel] || 'Custom role — grant exactly the permissions this role should have.'}</p>

      {isOwner && <div className="pe-note pe-note--lock">The Owner is the workspace creator — always a Max seat with every permission, including billing. This role can't be edited.</div>}
      <div className="pe-baseline">
        Every permission is a toggle. The <span className="pe-base">default</span> (basic) rights are <b>ON by default</b> —
        turn any <b>off</b> to restrict this role. <span className="pe-ai">⚡ AI</span> works only on a <b>Max seat</b>
        (it can never be granted to a Power seat, whatever the role says). You have full control.
      </div>
      {err && <div className="pe-err">{err}</div>}

      {/* full-width permission grid */}
      <div className="pe2-grid">
        {(data.catalog || []).map((grp) => {
          const perms = grp.permissions;
          const on = perms.filter((p) => draft?.has(p.key)).length;
          return (
            <div key={grp.section} className="pe-sec">
              <div className="pe-sec-head">
                <span className="pe-sec-name">{grp.section}</span>
                {!isOwner && (
                  <button className="pe-sec-all" onClick={() => toggleSection(perms, on < perms.length)}>
                    {on < perms.length ? 'Enable all' : 'Disable all'}
                  </button>
                )}
                <span className="pe-sec-count">{on}/{perms.length}</span>
              </div>
              {perms.map((p) => {
                const checked = isOwner || draft?.has(p.key);
                return (
                  <label key={p.key} className={`pe-perm${checked ? ' is-on' : ''}${isOwner ? ' is-lock' : ''}`}>
                    <input type="checkbox" checked={!!checked} disabled={isOwner} onChange={() => toggle(p.key)} />
                    <span className="pe-check" />
                    <span className="pe-perm-label">{p.label}
                      {p.tier === 'ai' && <span className="pe-ai">⚡ Max seat</span>}
                      {p.tier === 'baseline' && <span className="pe-base">default</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
      </>)}
    </div>
  );
}
