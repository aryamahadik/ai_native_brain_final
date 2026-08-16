'use client';
import React from 'react';
import Icon from './icons';
import { Button } from '@/components/atmos-ui';
import api from '@/lib/livechatApi';
import { toast } from '@/lib/notify';

/**
 * The @Vernais initiative proposal card.
 *
 * STATE COMES FROM THE MESSAGE ROW, NOT FROM THIS COMPONENT.
 * Whether the card is still actionable is `msg.card.state`, which the server owns. Deriving it from
 * local component state is the exact bug the generate-initiative button has a written-up post-mortem
 * about — a second tab, a reload, or another member's browser would all disagree. Here, a commit
 * updates the row, the row is broadcast as a `message_update`, and every client re-renders frozen.
 * The tick boxes are local (they are just a pending selection); the commit is not.
 *
 * The server also re-reads the ticked items from the STORED card rather than trusting the request, so
 * a crafted POST cannot introduce a title or a target initiative the agent never proposed.
 */
export default function InitiativeProposalCard({ card, messageId }) {
  const open = card && card.state === 'open';
  const [picked, setPicked] = React.useState(() => {
    const s = {};
    (card?.items || []).forEach((i) => { s[i.key] = i.checked !== false; });
    return s;
  });
  const [targets, setTargets] = React.useState(() => {
    const s = {};
    (card?.items || []).forEach((i) => {
      s[i.key] = i.action === 'attach' && i.match?.initiative_id ? i.match.initiative_id : 'new';
    });
    return s;
  });
  const [busy, setBusy] = React.useState('');

  // A websocket update can replace this card after another browser commits it. Reset only for an
  // entirely new proposal, never while the user is making a choice on the current one.
  React.useEffect(() => {
    const nextPicked = {}, nextTargets = {};
    (card?.items || []).forEach((i) => {
      nextPicked[i.key] = i.checked !== false;
      nextTargets[i.key] = i.action === 'attach' && i.match?.initiative_id ? i.match.initiative_id : 'new';
    });
    setPicked(nextPicked);
    setTargets(nextTargets);
  }, [card?.id]);

  if (!card || card.type !== 'initiative_proposal') return null;
  const items = card.items || [];
  const chosen = items.filter((i) => picked[i.key]);

  async function act(action) {
    if (busy) return;
    setBusy(action);
    try {
      const res = await api.cardAction(messageId, action,
        action === 'commit' ? chosen.map((i) => i.key) : [],
        action === 'commit' ? Object.fromEntries(chosen.map((i) => [i.key, targets[i.key] || 'new'])) : {});
      if (res?.errors?.length) {
        toast(`${res.created?.length || 0} created · ${res.errors.length} failed`, 'error');
      } else if (action === 'commit') {
        const n = res?.created?.length || 0;
        toast(n === 1 ? 'Initiative created' : `${n} initiatives updated`, 'success');
      }
      // No local state change: the server broadcasts the updated message and the row re-renders.
    } catch (e) {
      toast(e?.message || 'Could not do that', 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className={`lc-prop${open ? '' : ' lc-prop--done'}`}>
      <div className="lc-prop__head">
        <Icon name="target" size={14} />
        <span className="lc-prop__title">
          {open ? 'Proposed initiatives' : card.state === 'committed' ? 'Captured' : 'Dismissed'}
        </span>
        {card.span ? <span className="lc-prop__span">from {card.span}</span> : null}
      </div>

      <ul className="lc-prop__list">
        {items.map((i) => {
          const done = (card.created || []).find((c) => c.key === i.key);
          const failed = (card.errors || []).find((c) => c.key === i.key);
          const target = targets[i.key] || (i.action === 'attach' && i.match?.initiative_id ? i.match.initiative_id : 'new');
          const selectedMatch = (i.matches || []).find((m) => m.initiative_id === target)
            || (i.match?.initiative_id === target ? i.match : null);
          const choices = i.matches || [];
          return (
            <li key={i.key} className={done ? 'is-done' : failed ? 'is-failed' : ''}>
              {open ? (
                <input
                  type="checkbox"
                  checked={!!picked[i.key]}
                  onChange={(e) => setPicked((p) => ({ ...p, [i.key]: e.target.checked }))}
                  aria-label={i.title}
                />
              ) : (
                <span className="lc-prop__mark" aria-hidden="true">
                  {/* `more`, not `dots`. The three-dot glyph is `dots` in the atmos-ui set but
                      `more` in this one, and livechat's Icon returns null for a name it does not
                      know — so the PENDING state (the default, before you commit the card) drew
                      nothing at all, while done and failed were fine. */}
                  <Icon name={done ? 'check' : failed ? 'x' : 'more'} size={12} />
                </span>
              )}
              <span className="lc-prop__body">
                <span className="lc-prop__name">{i.title}</span>
                {i.why ? <span className="lc-prop__why">{i.why}</span> : null}
                <span className="lc-prop__meta">
                  <span>{i.message_count} message{i.message_count === 1 ? '' : 's'}</span>
                  {i.files?.length ? <span>· {i.files.length} file{i.files.length === 1 ? '' : 's'}</span> : null}
                  {open && choices.length ? (
                    <label className="lc-prop__target">
                      <span>Save to</span>
                      <select value={target} onChange={(e) => setTargets((t) => ({ ...t, [i.key]: e.target.value }))}
                        aria-label={`Destination for ${i.title}`}>
                        <option value="new">New initiative</option>
                        {choices.map((m) => (
                          <option key={m.initiative_id} value={m.initiative_id}>
                            {m.human_id ? `${m.human_id} · ` : ''}{m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : selectedMatch ? (
                    <span className="lc-prop__tag" title={`match ${Math.round((selectedMatch.score || 0) * 100)}%`}>
                      → add to {selectedMatch.human_id || selectedMatch.name}
                    </span>
                  ) : (
                    <span className="lc-prop__tag lc-prop__tag--new">→ new initiative</span>
                  )}
                  {done?.human_id ? <span className="lc-prop__tag">{done.human_id}</span> : null}
                  {failed ? <span className="lc-prop__tag lc-prop__tag--err">failed</span> : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      {open ? (
        <div className="lc-prop__foot">
          <Button size="sm" variant="accent" disabled={!chosen.length || !!busy}
            onClick={() => act('commit')}>
            {busy === 'commit' ? 'Creating…'
              : chosen.length === items.length ? 'Save all'
                : `Save ${chosen.length} of ${items.length}`}
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act('dismiss')}>
            Dismiss
          </Button>
        </div>
      ) : null}
    </div>
  );
}
