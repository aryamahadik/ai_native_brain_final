'use client';

/*
  BiSaveModal — "Save chart, and put it on these dashboards".

  WHY A MODAL AND NOT A DROPDOWN: the ask is explicitly multi-select ("saved in one dashboard or more
  than one"), and the app's Menu closes on EVERY item click (overlays/Menu.js `pick`), so a Select
  cannot express it. The only in-app multi-select precedent is SectionFilter's submenu, which is a
  filter control. A Modal is the documented pattern for a create/save action and the smaller blast
  radius.

  The checkboxes are pre-ticked from the SERVER's `has_chart`, not re-derived in the browser: a chart
  added to a dashboard from somewhere else would otherwise show unticked and then be silently
  re-added. The append endpoint is idempotent, so a stale tick cannot duplicate a tile — but it would
  lie to the user about where the chart already lives.
*/

import { useEffect, useState } from 'react';
import { Button, Checkbox, Icon, Input, Modal, Spinner } from '@/components/atmos-ui';
import { listDashboardsFor } from './biExtra';

export default function BiSaveModal({ open, onClose, editingId, title, onTitle, placeholder, onSubmit }) {
  const [list, setList] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [newTitle, setNewTitle] = useState('');
  const [newTitles, setNewTitles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setList(null); setErr(''); setNewTitle(''); setNewTitles([]);
    listDashboardsFor(editingId)
      .then((d) => {
        if (!alive) return;
        setList(d);
        setPicked(new Set(d.filter((x) => x.has_chart).map((x) => x.id)));
      })
      .catch((e) => { if (alive) { setList([]); setErr(String(e.message || e)); } });
    return () => { alive = false; };
  }, [open, editingId]);

  if (!open) return null;

  const toggle = (id) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const addNew = () => {
    const t = newTitle.trim();
    if (!t) return;
    setNewTitles((p) => (p.includes(t) ? p : [...p, t]));
    setNewTitle('');
  };

  const submit = async () => {
    setBusy(true); setErr('');
    try {
      // a dashboard that ALREADY holds the chart is left in the list: the endpoint is append-only and
      // idempotent, so re-sending it keeps the tile exactly where the user placed it
      await onSubmit({ dashboardIds: [...picked], newTitles });
      onClose();
    } catch (e) {
      setErr(String(e.message || e));
    } finally { setBusy(false); }
  };

  const n = picked.size + newTitles.length;

  return (
    <Modal open onClose={onClose} eyebrow="BI" title={editingId ? 'Update chart' : 'Save chart'}
      footer={(
        <>
          <span className="faint bi-save__count">
            {n ? `${n} dashboard${n === 1 ? '' : 's'} selected` : 'Saved to the chart library only'}
          </span>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={submit} disabled={busy}>
            {busy ? <Spinner /> : <Icon name="check" size={14} />} {editingId ? 'Update' : 'Save'}
          </Button>
        </>
      )}>
      <div className="bi-save">
        <label className="bi-save__lbl" htmlFor="bi-save-title">Chart name</label>
        <Input id="bi-save-title" value={title} placeholder={placeholder}
          onChange={(e) => onTitle(e.target.value)} />

        <div className="bi-save__hd">Add to dashboards</div>
        {list === null ? (
          <div className="bi-save__none"><Spinner /> Loading dashboards…</div>
        ) : !list.length ? (
          <div className="bi-save__none">No dashboards yet — create one below.</div>
        ) : (
          <div className="bi-save__list">
            {list.map((d) => (
              <div key={d.id} className="bi-save__row" onClick={() => toggle(d.id)}>
                <Checkbox checked={picked.has(d.id)} onChange={() => toggle(d.id)} />
                <span className="bi-save__t">{d.title}</span>
                <span className="bi-save__n">
                  {d.tile_count} tile{d.tile_count === 1 ? '' : 's'}
                  {d.has_chart ? ' · already on it' : ''}
                </span>
              </div>
            ))}
          </div>
        )}

        {newTitles.length ? (
          <div className="bi-save__new">
            {newTitles.map((t) => (
              <span key={t} className="bi-save__chip">
                <Icon name="grid" size={11} /> {t}
                <button type="button" onClick={() => setNewTitles((p) => p.filter((x) => x !== t))}>
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div className="bi-save__add">
          <Input value={newTitle} placeholder="New dashboard name…"
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNew(); } }} />
          <Button variant="ghost" size="sm" onClick={addNew} disabled={!newTitle.trim()}>
            <Icon name="plus" size={13} /> Create
          </Button>
        </div>

        {err ? <div className="bi-save__err"><Icon name="alertTriangle" size={13} /> {err}</div> : null}
      </div>
    </Modal>
  );
}
