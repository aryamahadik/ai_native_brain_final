'use client';
/* ─────────────────────────────────────────────────────────────────────────────
   LocalFileThumb — real-content thumbnail for a file that has NOT been uploaded
   yet, i.e. one that exists only as a browser `File`/`Blob` in a draft.

   Same contract as <FileThumb>, sourced entirely client-side: an image/video
   becomes an object URL (revoked on unmount — a leaked blob URL pins the whole
   file in memory), a text-family file is READ and typeset on the paper sheet.
   A pdf/office/archive has no client-side renderer, so it degrades to the glyph
   until it is uploaded and the server can rasterize it.
   ──────────────────────────────────────────────────────────────────────────── */
import { useEffect, useState } from 'react';
import FileThumb from './FileThumb';
import { toFileItem, isTextFamily, extOf } from './fileRecord';

const TEXT_HEAD = 4000;   // only the head is read — the sheet shows ~40 lines

export default function LocalFileThumb({ file, size = 24, radius, className = '' }) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');

  useEffect(() => {
    setUrl(''); setText('');
    if (!file) return undefined;
    const mime = (file.type || '').toLowerCase();
    const ext = extOf(file.name);
    const isMedia = (mime.startsWith('image/') && mime !== 'image/svg+xml' && ext !== 'svg')
      || mime.startsWith('video/');
    if (isMedia) {
      const u = URL.createObjectURL(file);
      setUrl(u);
      return () => URL.revokeObjectURL(u);
    }
    if (!isTextFamily(ext, mime)) return undefined;
    let alive = true;
    const fr = new FileReader();
    fr.onload = () => { if (alive) setText(String(fr.result || '').slice(0, 600)); };
    fr.onerror = () => {};
    try { fr.readAsText(file.slice(0, TEXT_HEAD)); } catch { /* unreadable → glyph */ }
    return () => { alive = false; try { fr.abort(); } catch { /* already done */ } };
  }, [file]);

  if (!file) return null;
  const it = toFileItem(
    { name: file.name, mime: file.type },
    { id: '', preview: text, has_content: !!url },
  );
  return (
    <FileThumb it={it} size={size} radius={radius} className={className}
               thumbUrl={() => url} mediaUrl={() => url} />
  );
}
