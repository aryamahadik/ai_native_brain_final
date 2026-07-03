'use client';
// FileBadge — `UI.fileBadge(ext)` port. Colored file-type badge (pdf red, csv/xls
// green, doc blue, ppt/key orange, img purple, fig pink, json teal…). Use for
// every file reference (it opens the FileViewer when clicked — wired later).
import React from 'react';

const FILECOL = {
  pdf: '#e0443d', csv: '#1f9d57', xls: '#1f9d57', xlsx: '#1f9d57', doc: '#2f6bff', docx: '#2f6bff',
  ppt: '#d0673f', key: '#d0673f', png: '#9a5cb8', jpg: '#9a5cb8', jpeg: '#9a5cb8', fig: '#cf3f93',
  zip: '#c77d12', json: '#0e9488', txt: '#6c665e', md: '#6c665e',
};

export default function FileBadge({ ext, size = 30, className = '', style, ...rest }) {
  const e = (ext || '?').toLowerCase();
  const c = FILECOL[e] || '#6c665e';
  return (
    <span
      className={['filebadge', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size, background: c, ...style }}
      {...rest}
    >
      <span>{e.toUpperCase().slice(0, 4)}</span>
    </span>
  );
}
