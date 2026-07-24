/* inlineText — tiny helpers for the marker-based inline format (**bold**, *italic*, `code`). */
export function stripMarks(s) {
  return String(s || '')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')   // [label](url) → label
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/~~(.+?)~~/g, '$1');
}

// slugify a heading for an anchor id
export function slugify(s) {
  return stripMarks(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'section';
}
