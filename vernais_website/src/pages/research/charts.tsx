import { useEffect, useId, useRef, useState } from 'react';

/**
 * Chart primitives for /research.
 *
 * Hand-rolled SVG and CSS rather than a charting dependency: the site ships no
 * chart library, and drawing these directly is the only way to make them read
 * as part of the page rather than as an embedded widget.
 *
 * The visual rule throughout is the site's own: nothing is boxed. A figure is
 * type, a hairline and a mark on open paper. Comparators never get a bar of
 * their own, because four stacked bars per row is a table pretending to be a
 * chart; they are ticks on the same track, which is quieter and easier to read
 * against.
 */

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [shown, setShown] = useState(prefersReducedMotion);
  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return { ref, shown };
}

const fmt = (v: number) => (v % 1 === 0 ? String(v) : v.toFixed(1));

/* ── comparison track: one bar, comparators as ticks ────────────────────── */

export interface Tick {
  key: string;
  label: string;
  value: number;
}

export function TrackRow({
  label,
  value,
  ticks = [],
  shown,
  delay = 0,
}: {
  label: string;
  value: number;
  ticks?: Tick[];
  shown: boolean;
  delay?: number;
}) {
  return (
    <div className="rx-row">
      <div className="rx-row__head">
        <span className="rx-row__label">{label}</span>
        <span className="rx-row__value">{fmt(value)}%</span>
      </div>
      <div className="rx-row__track">
        <span
          className="rx-row__fill"
          style={{ width: shown ? `${value}%` : '0%', transitionDelay: `${delay}ms` }}
        />
        {ticks.map((t) => (
          <span
            key={t.key}
            className="rx-row__tick"
            style={{
              left: `${t.value}%`,
              opacity: shown ? 1 : 0,
              transitionDelay: `${delay + 340}ms`,
            }}
          >
            <span className="rx-row__tip">
              {t.label} {fmt(t.value)}%
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function ComparisonChart({
  rows,
  tickLabels,
}: {
  rows: { label: string; value: number; ticks?: Tick[] }[];
  tickLabels?: string[];
}) {
  const { ref, shown } = useReveal<HTMLDivElement>();
  return (
    <div className="rx-chart" ref={ref}>
      {rows.map((r, i) => (
        <TrackRow key={r.label} {...r} shown={shown} delay={i * 70} />
      ))}
      {tickLabels && tickLabels.length > 0 && (
        <p className="rx-key">
          <span className="rx-key__bar" /> Vernais
          <span className="rx-key__tick" /> {tickLabels.join(' · ')}
        </p>
      )}
    </div>
  );
}

/* ── line chart, unboxed ────────────────────────────────────────────────── */

export function LineChart({
  points,
  label,
  xTicks,
  yMin = 0,
  yMax = 100,
  color = '#5b9bd5',
  formatX = (x: number) => String(x),
}: {
  points: { x: number; y: number }[];
  label: string;
  xTicks: number[];
  yMin?: number;
  yMax?: number;
  color?: string;
  formatX?: (x: number) => string;
}) {
  const { ref, shown } = useReveal<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const W = 720;
  const H = 250;
  const P = { t: 30, r: 26, b: 40, l: 46 };
  const xs = points.map((p) => p.x);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const px = (x: number) => P.l + ((x - xMin) / (xMax - xMin || 1)) * (W - P.l - P.r);
  const py = (y: number) => H - P.b - ((y - yMin) / (yMax - yMin || 1)) * (H - P.t - P.b);
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`)
    .join(' ');
  const area = `${d} L${px(points[points.length - 1].x).toFixed(1)} ${H - P.b} L${px(
    points[0].x,
  ).toFixed(1)} ${H - P.b} Z`;

  return (
    <div className="rx-line" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <defs>
          <linearGradient id={`g${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.16" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[yMin, (yMin + yMax) / 2, yMax].map((t) => (
          <g key={t}>
            <line x1={P.l} y1={py(t)} x2={W - P.r} y2={py(t)} className="rx-line__grid" />
            <text x={P.l - 12} y={py(t) + 4} className="rx-line__ytick">
              {t}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#g${gid})`} className={shown ? 'is-in' : ''} />
        <path
          d={d}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`rx-line__path${shown ? ' is-in' : ''}`}
        />
        {points.map((p, i) => (
          <g key={p.x}>
            <circle
              cx={px(p.x)}
              cy={py(p.y)}
              r={hover === i ? 6.5 : 4.5}
              fill="#fff"
              stroke={color}
              strokeWidth="2"
              className={shown ? 'is-in' : ''}
            />
            {hover === i && (
              <text x={px(p.x)} y={py(p.y) - 18} className="rx-line__hot">
                {p.y.toFixed(1)}%
              </text>
            )}
            <rect
              x={px(p.x) - 26}
              y={P.t}
              width={52}
              height={H - P.t - P.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={px(t)} y={H - 12} className="rx-line__xtick">
            {formatX(t)}
          </text>
        ))}
      </svg>
    </div>
  );
}

/* ── leaderboard, unboxed ───────────────────────────────────────────────── */

export function Leaderboard({
  rows,
  max = 70,
}: {
  rows: { name: string; value: number; us?: boolean }[];
  max?: number;
}) {
  const { ref, shown } = useReveal<HTMLOListElement>();
  return (
    <ol className="rx-lb" ref={ref}>
      {rows.map((r, i) => (
        <li className={`rx-lb__row${r.us ? ' is-us' : ''}`} key={r.name}>
          <span className="rx-lb__n">{String(i + 1).padStart(2, '0')}</span>
          <span className="rx-lb__name">{r.name}</span>
          <span className="rx-lb__track">
            <span
              className="rx-lb__fill"
              style={{
                width: shown ? `${(r.value / max) * 100}%` : '0%',
                transitionDelay: `${i * 60}ms`,
              }}
            />
          </span>
          <span className="rx-lb__val">{r.value.toFixed(1)}%</span>
        </li>
      ))}
    </ol>
  );
}

/* ── ability chart with metric switch ───────────────────────────────────── */

export function AbilityChart({
  rows,
  aLabel,
  bLabel,
}: {
  rows: { label: string; a: number; b: number }[];
  aLabel: string;
  bLabel: string;
}) {
  const { ref, shown } = useReveal<HTMLDivElement>();
  const [metric, setMetric] = useState<'a' | 'b'>('a');
  return (
    <div className="rx-chart" ref={ref}>
      <Switch
        options={[
          { id: 'a', label: aLabel },
          { id: 'b', label: bLabel },
        ]}
        value={metric}
        onChange={(v) => setMetric(v as 'a' | 'b')}
      />
      <div className="rx-chart__rows">
        {rows.map((r, i) => (
          <TrackRow
            key={r.label}
            label={r.label}
            value={metric === 'a' ? r.a : r.b}
            shown={shown}
            delay={i * 45}
          />
        ))}
      </div>
    </div>
  );
}

/* ── pill switch ────────────────────────────────────────────────────────── */

export function Switch({
  options,
  value,
  onChange,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="rx-switch" role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          className={value === o.id ? 'is-on' : ''}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── headline figure ────────────────────────────────────────────────────── */

export function Stat({
  value,
  unit = '%',
  caption,
  sub,
}: {
  value: string;
  unit?: string;
  caption: string;
  sub?: string;
}) {
  return (
    <div className="rx-stat">
      <div className="rx-stat__v">
        {value}
        <span className="rx-stat__u">{unit}</span>
      </div>
      <div className="rx-stat__c">{caption}</div>
      {sub && <div className="rx-stat__s">{sub}</div>}
    </div>
  );
}
