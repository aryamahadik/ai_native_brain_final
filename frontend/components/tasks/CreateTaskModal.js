'use client';
/* ============================================================================
   CREATE TASK — the shared "New task" flow, opened from the My-tasks toolbar
   (and reusable from an initiative's Act pane). Faithful structural port of
   the reference CreateTaskModal.tsx's field layout (Modal → .ntm form: title,
   grid of type/assignee/estimate, description) — real atmosphor `.ntm*`
   classes (act.css) so it matches the vanilla create modal 1:1.

   DATA-SOURCE difference from the reference (not a gap — the reference is a
   client mock; this is wired to the real backend): the reference's Task/Bug
   toggle + Priority/Due-date/Blocked-by/Overview-AI fields assume a richer
   client-side ticket model. The real Act backend (act/api_routes.py TaskIn)
   only accepts title/description/flow/assignee/dev_hours on create — priority
   cascades read-only from the initiative, due dates come from the scheduler,
   and a "bug" is always filed *under* an existing task (fileBug(tid,...)),
   never created standalone. So this modal creates a real TASK with the real
   creatable fields, via `actApi.createTasks(iid, [row])` — the same call
   ActTab's own "Add task" button makes — and lets the caller (My tasks) pick
   which initiative it files into.

   Every interactive control is atmos-ui (Modal / Select) — no native <select>.
   ============================================================================ */
import { useEffect, useState } from 'react';
import api from '@/lib/actApi';
import { toast } from '@/lib/notify';
import { FLOW_META, TYPE_ICON } from '@/components/act/util';
import { Modal, Select, Button, Icon } from '@/components/atmos-ui';

export default function CreateTaskModal({
  open, onClose, iniList = [], members = [], defaultIni = '', onCreated,
}) {
  const [ini, setIni] = useState(defaultIni || (iniList[0] && iniList[0].id) || '');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [flow, setFlow] = useState('tech');
  const [assignee, setAssignee] = useState('');
  const [est, setEst] = useState('4');
  const [busy, setBusy] = useState(false);

  // reset the draft each time the modal opens (never during render).
  useEffect(() => {
    if (!open) return;
    setIni(defaultIni || (iniList[0] && iniList[0].id) || '');
    setTitle(''); setDesc(''); setFlow('tech'); setAssignee(''); setEst('4');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const iniOpts = iniList.map((x) => ({ value: x.id, label: `${x.code} · ${x.name}`, dot: x.color }));
  const typeOpts = Object.keys(FLOW_META).map((k) => ({ value: k, label: FLOW_META[k].label, icon: TYPE_ICON[k] }));
  const memberOpts = members.map((m) => ({ value: m.id, label: m.name || m.email || m.id, avatarId: m.avatar, avatarSeed: m.email || m.name }));

  const create = async () => {
    if (!ini || !title.trim() || busy) return;
    setBusy(true);
    try {
      const person = members.find((m) => m.id === assignee);
      const row = {
        title: title.trim(),
        flow,
        dev_hours: Math.max(1, parseInt(est, 10) || 1),
        ...(desc.trim() ? { description: desc.trim() } : null),
        ...(person ? { assignee: { id: person.id, name: person.name, email: person.email, avatar: person.avatar } } : null),
      };
      const r = await api.createTasks(ini, [row]);
      const created = (r.tasks || []).slice(-1)[0];
      toast(`${(created && (created.human_id || created.task_ref)) || 'Task'} created`, { type: 'success' });
      onCreated && onCreated(ini, created);
      onClose && onClose();
    } catch (e) { toast(e.message || 'Could not create the task.', { type: 'error' }); }
    finally { setBusy(false); }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="ACT · NEW TASK"
      title="Create a task"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="accent" onClick={create} disabled={!ini || !title.trim() || busy}>
            <Icon name="check" size={13} />{busy ? 'Creating…' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="ntm">
        {/* Title */}
        <div className="ntm-f">
          <span className="ntm-k">Title</span>
          <input className="input" placeholder="What needs doing?"
            value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </div>

        <div className="ntm-grid">
          {/* Initiative */}
          <div className="ntm-f">
            <span className="ntm-k">Initiative</span>
            <Select value={ini} onChange={setIni} options={iniOpts} placeholder="Choose an initiative" search />
          </div>

          {/* Type · workflow */}
          <div className="ntm-f">
            <span className="ntm-k">Type · workflow</span>
            <Select value={flow} onChange={setFlow} options={typeOpts} />
          </div>

          {/* Assignee */}
          <div className="ntm-f">
            <span className="ntm-k">Assignee <span className="ntm-opt">optional</span></span>
            <Select value={assignee} onChange={setAssignee} options={memberOpts} placeholder="Unassigned" search />
          </div>

          {/* Estimate */}
          <div className="ntm-f">
            <span className="ntm-k">Estimate</span>
            <span className="row gap1">
              <input className="input" style={{ width: 74 }} value={est}
                onChange={(e) => setEst(e.target.value.replace(/[^0-9]/g, ''))} />h
            </span>
          </div>
        </div>

        {/* Description */}
        <div className="ntm-f">
          <span className="ntm-k">Description <span className="ntm-opt">optional</span></span>
          <textarea className="input ntm-ta" placeholder="Context, problem, goal…"
            value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>

        <p className="faint" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.5 }}>
          Starts in <b className="strong">To Do</b> on the {FLOW_META[flow].label} workflow.
        </p>
      </div>
    </Modal>
  );
}
