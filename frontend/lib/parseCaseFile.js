/** Split an RJR investigation narrative into lead + sections. */
export function parseCaseFile(text) {
  const t = (text || '').trim();
  const out = { lead: '', happened: '', impact: '', verdict: '', hasSections: false };
  if (!t) return out;

  const markers = [
    { key: 'happened', title: 'What happened' },
    { key: 'impact', title: 'Measured impact' },
    { key: 'verdict', title: 'Verdict' },
  ];

  const positions = [];
  for (const m of markers) {
    const re = new RegExp(`^##\\s*${m.title.replace(/\s+/g, '\\s+')}\\s*$`, 'im');
    const match = re.exec(t);
    if (match) positions.push({ ...m, index: match.index, end: match.index + match[0].length });
  }

  if (!positions.length) {
    out.lead = t;
    return out;
  }

  out.hasSections = true;
  positions.sort((a, b) => a.index - b.index);
  out.lead = t.slice(0, positions[0].index).trim();

  for (let i = 0; i < positions.length; i += 1) {
    const start = positions[i].end;
    const end = i + 1 < positions.length ? positions[i + 1].index : t.length;
    out[positions[i].key] = t.slice(start, end).trim();
  }
  return out;
}

/** Build { F1: { id, claim, node_id, timestamp }, E2: … } from investigation result. */
export function buildEvidenceCitations(result) {
  const timeByRef = {};
  for (const row of result?.timeline || []) {
    if (row?.ref && row?.time) timeByRef[row.ref] = row.time;
  }
  const map = {};
  for (const row of result?.evidence_chain || []) {
    const id = row?.cite;
    if (!id || map[id]) continue;
    map[id] = {
      id,
      claim: row.claim,
      node_id: row.node_id,
      timestamp: row.timestamp || timeByRef[id] || null,
    };
  }
  return map;
}

// Readable dates the synthesis LLM writes — styled as-is, never re-formatted in UI.
const MONTH =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|'
  + 'Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const DATE_RE = new RegExp(
  `(?:${MONTH})\\s+\\d{1,2},?\\s+\\d{4}(?:\\s+at\\s+\\d{1,2}:\\d{2}\\s*(?:AM|PM)(?:\\s+UTC)?)?`,
  'gi',
);
const PAREN_CITE_RE = /\(([FE]\d+)\)/g;
const BARE_CITE_RE = /(?<!\()(?<![@.\d])([FE]\d+)\b(?!\))/g;
const BOLD_RE = /(\*\*[^*]+\*\*)/g;

function overlaps(spans, start, end) {
  return spans.some((s) => start < s.end && end > s.start);
}

/** Turn prose into React-friendly token list [{ kind, value?, id? }, …]. */
export function tokenizeProse(text) {
  const src = String(text || '');
  if (!src) return [];

  const spans = [];
  let m;

  PAREN_CITE_RE.lastIndex = 0;
  while ((m = PAREN_CITE_RE.exec(src)) !== null) {
    spans.push({ start: m.index, end: m.index + m[0].length, kind: 'cite', id: m[1] });
  }
  BARE_CITE_RE.lastIndex = 0;
  while ((m = BARE_CITE_RE.exec(src)) !== null) {
    if (overlaps(spans, m.index, m.index + m[0].length)) continue;
    spans.push({ start: m.index, end: m.index + m[0].length, kind: 'cite', id: m[1] });
  }
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(src)) !== null) {
    if (overlaps(spans, m.index, m.index + m[0].length)) continue;
    spans.push({ start: m.index, end: m.index + m[0].length, kind: 'when', value: m[0] });
  }
  BOLD_RE.lastIndex = 0;
  while ((m = BOLD_RE.exec(src)) !== null) {
    if (overlaps(spans, m.index, m.index + m[0].length)) continue;
    spans.push({ start: m.index, end: m.index + m[0].length, kind: 'bold', value: m[1].slice(2, -2) });
  }
  spans.sort((a, b) => a.start - b.start);

  const tokens = [];
  let last = 0;
  for (const span of spans) {
    if (span.start > last) tokens.push({ kind: 'text', value: src.slice(last, span.start) });
    if (span.kind === 'cite') tokens.push({ kind: 'cite', id: span.id });
    else if (span.kind === 'when') tokens.push({ kind: 'when', value: span.value });
    else if (span.kind === 'bold') tokens.push({ kind: 'bold', value: span.value });
    last = span.end;
  }
  if (last < src.length) tokens.push({ kind: 'text', value: src.slice(last) });
  return tokens;
}

export function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter(Boolean);
}
