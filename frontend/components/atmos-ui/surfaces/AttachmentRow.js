'use client';
import React from 'react';
import FileBadge from '../primitives/FileBadge';
import { useFileViewer } from '../overlays/FileViewer';

export default function AttachmentRow({ file = {}, tag, className = '', onClick, children, ...rest }) {
  const openFile = useFileViewer();
  const ext = (file.ext || (file.name || '').split('.').pop() || 'file').toLowerCase();
  return (
    <div  onClick={(e) => { onClick ? onClick(e) : openFile(file); }} {...rest}>
      <FileBadge ext={ext} size={26} />
      <div >
        <div >{file.name || children}</div>
      </div>
      {tag && <span  >{tag}</span>}
    </div>
  );
}
