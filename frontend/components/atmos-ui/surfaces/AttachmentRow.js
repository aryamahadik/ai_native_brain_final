'use client';
// AttachmentRow — `.att-row` (views.css). File/evidence row (FileBadge + title +
// mono tag), hairline-divided; clicking opens the FileViewer (every file reference
// is clickable). Pass `file` {name, ext, size, by} and optional `tag`.
import React from 'react';
import FileBadge from '../primitives/FileBadge';
import { useFileViewer } from '../overlays/FileViewer';

export default function AttachmentRow({ file = {}, tag, className = '', onClick, children, ...rest }) {
  const openFile = useFileViewer();
  const ext = (file.ext || (file.name || '').split('.').pop() || 'file').toLowerCase();
  return (
    <div className={['att-row', className].filter(Boolean).join(' ')} onClick={(e) => { onClick ? onClick(e) : openFile(file); }} {...rest}>
      <FileBadge ext={ext} size={26} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.name || children}</div>
      </div>
      {tag && <span className="mono faint" style={{ fontSize: 'var(--t-2xs)', flex: 'none', whiteSpace: 'nowrap' }}>{tag}</span>}
    </div>
  );
}
