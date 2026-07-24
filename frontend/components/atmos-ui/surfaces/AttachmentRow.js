'use client';
// AttachmentRow — `.att-row` (views.css). File/evidence row (the file's own content +
// title + mono tag), hairline-divided; clicking opens the FileViewer (every file
// reference is clickable). Pass `file` {name, ext, size, by} — plus `id`/`preview` when
// the caller has them, so the row leads with the REAL file instead of the type glyph.
import React from 'react';
import FileThumb from '../../common/FileThumb';
import { toFileItem } from '../../common/fileRecord';
import { useFileViewer } from '../overlays/FileViewer';

export default function AttachmentRow({ file = {}, tag, className = '', onClick, children, ...rest }) {
  const openFile = useFileViewer();
  return (
    <div className={['att-row', className].filter(Boolean).join(' ')} onClick={(e) => { onClick ? onClick(e) : openFile(file); }} {...rest}>
      <FileThumb it={toFileItem(file, { has_content: !!file.id })} size={26} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-strong)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.name || children}</div>
      </div>
      {tag && <span className="mono faint" style={{ fontSize: 'var(--t-2xs)', flex: 'none', whiteSpace: 'nowrap' }}>{tag}</span>}
    </div>
  );
}
