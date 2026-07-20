'use client';
/* ============================================================================
   TAG PILL — the one bordered, colour-coded tag used across Validate, Decide
   and the evidence/solution views.

   Tags used to render as `chip chip--mono`: every one of them the same muted
   grey, so a row with five tags read as an undifferentiated smear and you had
   to read each word to tell them apart.

   The colour is DERIVED from the tag text, not assigned, which matters:
     • the same tag is the same colour everywhere it appears, in every row and
       every view, with no palette registry to keep in sync;
     • a tag we have never seen before still gets a stable colour.

   Only the HUE comes from the hash. Saturation and lightness are fixed per
   theme in CSS, so contrast is guaranteed in both light and dark instead of
   depending on whatever the hash happened to produce (a random full RGB hash
   is exactly how you end up with unreadable yellow-on-white pills).
   ========================================================================= */
import React from 'react';

/* Number of hues on the wheel. QUANTISED on purpose: a raw `hash % 360` let two unrelated tags
   land a couple of degrees apart (measured: `design` vs `api` were ΔOklab 0.007 — visually the
   same colour, so the colour carried no information). Snapping to 16 evenly-spaced steps means
   two tags are either clearly different (≥22.5° apart) or share a colour outright, which is the
   honest trade every label system makes — GitHub's included. */
export const TAG_HUE_STEPS = 16;

/* djb2 — small, fast, well-distributed for short strings. Stable across reloads
   and machines (no Math.random, no insertion-order dependence). */
export function tagHue(input) {
  const s = String(input == null ? '' : input).trim().toLowerCase();
  if (!s) return 0;
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return Math.round((Math.abs(h) % TAG_HUE_STEPS) * (360 / TAG_HUE_STEPS));
}

/* A tag may arrive as a plain string or as an object from any of several
   producers — normalise once here so no call site has to. */
export function tagText(t) {
  if (t == null) return '';
  if (typeof t === 'string') return t;
  if (typeof t === 'number') return String(t);
  return t.name || t.label || t.title || t.value || t.tag || '';
}

export default function TagPill({ children, tone, title, mono = true, className = '', style }) {
  const text = tagText(children);
  if (!text) return null;
  // `tone` lets a caller pin a semantic colour (a status, a type) instead of the
  // hashed one, while keeping the identical pill shape.
  const hue = tone == null ? tagHue(text) : null;
  return (
    <span
      className={`tagpill${mono ? ' tagpill--mono' : ''}${tone ? ` tagpill--${tone}` : ''}${className ? ` ${className}` : ''}`}
      style={hue == null ? style : { ...(style || {}), '--tp-h': hue }}
      title={title || text}
    >
      {text}
    </span>
  );
}

/* Convenience: a whole list of tags, de-duplicated and capped, with a "+N" for
   the remainder so a long tag list can never blow out a table row. */
export function TagPills({ tags, limit = 8, tone, className = '', style }) {
  const seen = new Set();
  const list = [];
  for (const t of (Array.isArray(tags) ? tags : [])) {
    const text = tagText(t);
    const key = text.trim().toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    list.push(text);
  }
  if (!list.length) return null;
  const shown = list.slice(0, limit);
  const rest = list.length - shown.length;
  return (
    <span className={`tagpills${className ? ` ${className}` : ''}`} style={style}>
      {shown.map((t) => <TagPill key={t} tone={tone}>{t}</TagPill>)}
      {rest > 0 && (
        <span className="tagpill tagpill--more" title={list.slice(limit).join(', ')}>{`+${rest}`}</span>
      )}
    </span>
  );
}
