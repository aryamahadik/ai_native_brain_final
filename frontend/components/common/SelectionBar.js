'use client';

/* SelectionBar — the floating action bar that appears while rows are multi-selected.
   Shared by the Pages rail and the Storage browser so both surfaces get the same affordances and
   the same shortcut hints. Purely presentational: every action is the caller's. */

import { Button, Icon } from '@/components/atmos-ui';
import './selectionbar.css';

export default function SelectionBar({
  count, clipCount = 0, noun = 'item', onCopy, onPaste, onDelete, onClear, busy = false, extra,
}) {
  if (!count && !clipCount) return null;
  const n = count === 1 ? noun : `${noun}s`;
  return (
    <div className="sel-bar" role="toolbar" aria-label="Selection actions">
      <span className="sel-bar__n">
        <strong className="mono">{count}</strong> {n} selected
      </span>
      <span className="sel-bar__sep" aria-hidden="true" />
      {onCopy ? (
        <Button size="sm" variant="ghost" disabled={!count || busy} onClick={onCopy} title="Copy (⌘C)">
          <Icon name="copy" size={13} />Copy
        </Button>
      ) : null}
      {onPaste ? (
        <Button size="sm" variant="ghost" disabled={!clipCount || busy} onClick={onPaste} title="Paste (⌘V)">
          <Icon name="plus" size={13} />Paste{clipCount ? ` ${clipCount}` : ''}
        </Button>
      ) : null}
      {extra}
      {onDelete ? (
        <Button size="sm" variant="ghost" className="btn--ghost-danger" disabled={!count || busy} onClick={onDelete} title="Delete (⌫)">
          <Icon name="trash" size={13} />{busy ? 'Deleting…' : 'Delete'}
        </Button>
      ) : null}
      <span className="sel-bar__sep" aria-hidden="true" />
      <button type="button" className="sel-bar__x" onClick={onClear} aria-label="Clear selection" title="Clear (Esc)">
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}
