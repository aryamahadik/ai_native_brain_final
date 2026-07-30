'use client';

/* Mini chart-type marks for the visualization gallery.
   WHY these exist: the shared atmos-ui icon set has NINE chart-ish glyphs for the TWENTY-ONE chart
   types here, so the gallery was rendering the same `layers` mark for "Stacked column" and
   "100% stacked", the same `activity` squiggle for "Area" and "Stacked area", and the same `target`
   circle for three different composition charts. With labels that is merely redundant; in an
   icon-first gallery it is unusable — you cannot tell the tiles apart.

   Each mark is drawn on a 16x16 grid, strokes at 1.4 so they stay crisp at 15-18px, and takes its
   colour from `currentColor` so the active/disabled tile states in bi.css drive it with no extra
   plumbing. Deliberately schematic: a mark has to be legible at 15px, so it shows the SHAPE of the
   chart (three rising bars, a sliced circle, a nested rectangle), never a faithful miniature. */

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' };
const F = { fill: 'currentColor', stroke: 'none' };

const MARKS = {
  // ── comparison ──
  bar: <><rect x="2" y="8" width="3" height="6" {...F} /><rect x="6.5" y="4.5" width="3" height="9.5" {...F} /><rect x="11" y="6.5" width="3" height="7.5" {...F} /></>,
  bar_stacked: <><rect x="3" y="8" width="4" height="6" {...F} /><rect x="3" y="4" width="4" height="3.2" {...F} opacity=".45" /><rect x="9" y="9.5" width="4" height="4.5" {...F} /><rect x="9" y="5.5" width="4" height="3.2" {...F} opacity=".45" /></>,
  bar_100: <><rect x="3" y="7" width="4" height="7" {...F} /><rect x="3" y="2.5" width="4" height="3.7" {...F} opacity=".45" /><rect x="9" y="9" width="4" height="5" {...F} /><rect x="9" y="2.5" width="4" height="5.7" {...F} opacity=".45" /></>,
  hbar: <><rect x="2" y="3" width="7" height="3" {...F} /><rect x="2" y="7.5" width="11" height="3" {...F} /><rect x="2" y="12" width="5" height="3" {...F} /></>,

  // ── trend ──
  line: <><path d="M2 12l3.5-4 3 2.2L14 4" {...S} /><circle cx="5.5" cy="8" r="1.15" {...F} /><circle cx="8.5" cy="10.2" r="1.15" {...F} /></>,
  area: <><path d="M2 13l4-5 3.2 2.6L14 4v9z" fill="currentColor" opacity=".28" /><path d="M2 13l4-5 3.2 2.6L14 4" {...S} /></>,
  area_stacked: <><path d="M2 14l4-3 3.2 1.6L14 9v5z" fill="currentColor" opacity=".5" /><path d="M2 9l4-4 3.2 2.4L14 4v5l-4.8 2.6L6 11 2 14z" fill="currentColor" opacity=".22" /><path d="M2 9l4-4 3.2 2.4L14 4" {...S} /></>,
  combo: <><rect x="2.5" y="8" width="3" height="6" {...F} /><rect x="10.5" y="6" width="3" height="8" {...F} /><path d="M2 6l5-2.5 5 3.5 2-1.5" {...S} /></>,

  // ── correlation ──
  scatter: <><circle cx="4" cy="11" r="1.5" {...F} /><circle cx="7.5" cy="6" r="1.5" {...F} /><circle cx="11" cy="9" r="1.5" {...F} /><circle cx="13" cy="4" r="1.5" {...F} /></>,
  bubble: <><circle cx="5" cy="10.5" r="3" {...S} /><circle cx="11.5" cy="5.5" r="2" {...S} /><circle cx="12" cy="12" r="1.3" {...F} /></>,
  heatmap: <><rect x="2" y="2" width="5" height="5" {...F} opacity=".3" /><rect x="9" y="2" width="5" height="5" {...F} opacity=".85" /><rect x="2" y="9" width="5" height="5" {...F} opacity=".6" /><rect x="9" y="9" width="5" height="5" {...F} opacity=".18" /></>,

  // ── composition ──
  pie: <><circle cx="8" cy="8" r="6" {...S} /><path d="M8 8V2a6 6 0 015.2 3z" {...F} /></>,
  donut: <><circle cx="8" cy="8" r="5.8" {...S} /><circle cx="8" cy="8" r="2.4" {...S} /><path d="M8 2.2A5.8 5.8 0 0113.4 6l-3.2 1.2A2.4 2.4 0 008 5.6z" {...F} /></>,
  treemap: <><rect x="2" y="2" width="7.5" height="7.5" {...F} opacity=".75" /><rect x="11" y="2" width="3" height="3.4" {...F} opacity=".4" /><rect x="11" y="6.8" width="3" height="2.7" {...F} opacity=".28" /><rect x="2" y="11" width="12" height="3" {...F} opacity=".5" /></>,
  funnel: <><path d="M2 3h12l-3.2 4.4v4.2L5.2 14V7.4z" {...S} /></>,
  waterfall: <><rect x="2" y="9" width="2.6" height="5" {...F} /><rect x="5.8" y="6" width="2.6" height="3.4" {...F} opacity=".6" /><rect x="9.6" y="4" width="2.6" height="3" {...F} opacity=".6" /><rect x="12.6" y="4" width="1.4" height="10" {...F} /></>,
  radar: <><path d="M8 1.6l5.6 4.1-2.1 6.6H4.5L2.4 5.7z" {...S} /><path d="M8 5l2.6 1.9-1 3.1H6.4l-1-3.1z" {...F} opacity=".45" /></>,

  // ── single value ──
  gauge: <><path d="M2.4 12a5.6 5.6 0 0111.2 0" {...S} /><path d="M8 12L11 7.6" {...S} /><circle cx="8" cy="12" r="1.1" {...F} /></>,
  kpi: <><path d="M3 4.5h6M3 8h10" {...S} /><rect x="3" y="10.6" width="4.4" height="3.4" {...F} /></>,

  // ── detail ──
  table: <><rect x="2" y="3" width="12" height="10" rx="1" {...S} /><path d="M2 6.4h12M6.6 6.4V13" {...S} /></>,
  pivot: <><rect x="2" y="3" width="12" height="10" rx="1" {...S} /><path d="M2 6.4h12M6.6 3v10M10.3 6.4V13" {...S} /></>,
};

/* An unmapped id renders a neutral placeholder rather than nothing, so adding a chart type to
   CHART_TYPES without a mark degrades to a visible-but-plain tile instead of a blank one. */
export function ChartGlyph({ id, size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {MARKS[id] || <rect x="3" y="3" width="10" height="10" rx="1.5" {...S} />}
    </svg>
  );
}

export default ChartGlyph;
