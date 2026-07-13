'use client';

/*
 * ReportDocument is deliberately NOT a ReportView wrapper. Investigation is an
 * evidence workspace; this is an editorial decision brief built from the same
 * immutable ReportSpec. Keeping the projection here prevents raw graph widgets,
 * expandable tool panels, and record-level navigation from leaking into Reports.
 */

import { AtmosphorMark } from '@/components/AtmosphorLogo';
import styles from './ReportDocument.module.css';

const MAX_CHARTS = 3;
const MAX_TIMELINE_EVENTS = 6;

const titleCase = (value) => (value ? `${String(value).slice(0, 1).toUpperCase()}${String(value).slice(1)}` : '—');
const shortDate = (value) => (value ? String(value).replace('T', ' ').slice(0, 10) : '—');

function plain(value) {
  return String(value || '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function sentence(value, limit = 310) {
  const text = plain(value);
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' '));
  return `${cut.slice(0, boundary > limit * 0.58 ? boundary : limit).trim()}…`;
}

function number(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value || '').replace(/[,$%]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function format(value) {
  const n = number(value);
  if (n === null) return plain(value) || '—';
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function blocksFor(sections, id) {
  return sections.filter((section) => section?.id === id).flatMap((section) => section?.blocks || []);
}

function allBlocks(sections) {
  return sections.flatMap((section) => (section?.blocks || []).map((block) => ({ ...block, sectionTitle: section?.title || '' })));
}

function chartSeries(block) {
  const chart = block?.chart || {};
  const rows = chart?.data?.series || chart?.data?.rows || [];
  const sample = rows.find((row) => row && typeof row === 'object') || {};
  const encoding = chart.encoding || {};
  const keys = Object.keys(sample);
  const labelKey = encoding.x || (Object.hasOwn(sample, 'category') ? 'category' : (Object.hasOwn(sample, 'time') ? 'time' : keys[0]));
  const valueKey = encoding.y || (Object.hasOwn(sample, 'value') ? 'value' : (Object.hasOwn(sample, 'count') ? 'count' : keys.find((key) => key !== labelKey)));
  const points = rows
    .filter((row) => row && typeof row === 'object' && number(row[valueKey]) !== null)
    .map((row) => ({ label: plain(row[labelKey]) || 'Unlabelled', value: number(row[valueKey]) }))
    .slice(0, 12);
  return { points, type: chart.type || 'bar' };
}

function scoreClass(value) {
  const pct = Math.round(number(value) || 0);
  if (pct >= 70) return styles.scoreHigh;
  if (pct < 50) return styles.scoreLow;
  return styles.scoreMedium;
}

function ConfidenceMark({ pct }) {
  const value = Math.max(0, Math.min(100, Math.round(number(pct) || 0)));
  const radius = 24;
  const dash = 2 * Math.PI * radius;
  return (
    <div className={styles.confidenceMark} aria-label={`${value}% confidence`}>
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle className={styles.confidenceTrack} cx="30" cy="30" r={radius} />
        <circle
          className={styles.confidenceValue}
          cx="30"
          cy="30"
          r={radius}
          strokeDasharray={dash}
          strokeDashoffset={dash * (1 - value / 100)}
        />
      </svg>
      <span>{value}%</span>
    </div>
  );
}

function MetricCard({ label, value, note, tone }) {
  return (
    <article className={`${styles.metricCard} ${tone ? styles[`metric${tone}`] : ''}`}>
      <span>{plain(label)}</span>
      <strong>{format(value)}</strong>
      {note ? <small>{plain(note)}</small> : null}
    </article>
  );
}

function ReportChart({ title, block }) {
  const { points, type } = chartSeries(block);
  if (!points.length) return null;
  const max = Math.max(...points.map((point) => Math.abs(point.value)), 1);
  const isTrend = ['line', 'area', 'step', 'annotated_line'].includes(type);
  const chartTitle = plain(title || block?.title || block?.sectionTitle || 'Evidence view');

  if (isTrend && points.length > 1) {
    const width = 560;
    const height = 190;
    const pad = { top: 18, right: 16, bottom: 36, left: 12 };
    const min = Math.min(...points.map((point) => point.value));
    const span = Math.max(max - min, 1);
    const coords = points.map((point, index) => {
      const x = pad.left + (index / (points.length - 1)) * (width - pad.left - pad.right);
      const y = pad.top + (1 - (point.value - min) / span) * (height - pad.top - pad.bottom);
      return [x, y];
    });
    const polyline = coords.map(([x, y]) => `${x},${y}`).join(' ');
    const area = `${coords[0][0]},${height - pad.bottom} ${polyline} ${coords.at(-1)[0]},${height - pad.bottom}`;
    return (
      <figure className={styles.chartCard}>
        <figcaption><span>{chartTitle}</span><b>{format(points.at(-1).value)}</b></figcaption>
        <svg className={styles.chartSvg} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={chartTitle}>
          {[0, 1, 2].map((line) => <line key={line} x1={pad.left} x2={width - pad.right} y1={pad.top + line * ((height - pad.top - pad.bottom) / 2)} y2={pad.top + line * ((height - pad.top - pad.bottom) / 2)} />)}
          <polygon className={styles.chartArea} points={area} />
          <polyline className={styles.chartLine} points={polyline} />
          {coords.map(([x, y], index) => <circle key={index} className={styles.chartPoint} cx={x} cy={y} r="3.5" />)}
          <text x={coords[0][0]} y={height - 10} textAnchor="start">{sentence(points[0].label, 18)}</text>
          <text x={coords.at(-1)[0]} y={height - 10} textAnchor="end">{sentence(points.at(-1).label, 18)}</text>
        </svg>
      </figure>
    );
  }

  return (
    <figure className={styles.chartCard}>
      <figcaption><span>{chartTitle}</span><b>{format(points.reduce((total, point) => total + point.value, 0))}</b></figcaption>
      <div className={styles.barChart} role="img" aria-label={chartTitle}>
        {points.slice(0, 7).map((point) => (
          <div key={`${point.label}-${point.value}`} className={styles.barRow}>
            <span title={point.label}>{sentence(point.label, 22)}</span>
            <i><b style={{ width: `${Math.max(3, (Math.abs(point.value) / max) * 100)}%` }} /></i>
            <strong>{format(point.value)}</strong>
          </div>
        ))}
      </div>
    </figure>
  );
}

function CausalBrief({ block, verdict }) {
  const lanes = Array.isArray(block?.lanes) ? block.lanes : [];
  const nodes = Array.isArray(block?.nodes) ? block.nodes : [];
  const steps = lanes.length
    ? lanes.flatMap((lane) => (lane?.nodes || lane?.steps || []).map((node) => ({ label: typeof node === 'object' ? node.label : node, lane: lane.label || lane.name })))
    : nodes.map((node) => ({ label: node?.label, lane: node?.type || node?.role }));
  const unique = [];
  steps.forEach((step) => {
    const label = sentence(step?.label, 134);
    if (label && !unique.some((item) => item.label === label)) unique.push({ ...step, label });
  });
  const selected = unique.slice(0, 4);
  if (!selected.length && !verdict) return null;
  return (
    <section className={styles.causalSection}>
      <div className={styles.sectionHeading}>
        <span>01</span><div><p>Decision logic</p><h2>The evidence path</h2></div>
      </div>
      <p className={styles.sectionIntro}>A concise, evidence-led account of the mechanism—not a navigable copy of the knowledge graph.</p>
      <div className={styles.causalFlow}>
        {(selected.length ? selected : [{ label: verdict, lane: 'Finding' }]).map((step, index) => (
          <article key={`${step.label}-${index}`}>
            <em>{String(index + 1).padStart(2, '0')}</em>
            <span>{plain(step.lane) || 'Evidence'}</span>
            <p>{step.label}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function EvidenceTimeline({ events }) {
  if (!events.length) return null;
  return (
    <section className={styles.timelineSection}>
      <div className={styles.sectionHeading}>
        <span>02</span><div><p>Evidence window</p><h2>What changed, in order</h2></div>
      </div>
      <ol className={styles.timeline}>
        {events.slice(0, MAX_TIMELINE_EVENTS).map((event, index) => (
          <li key={event.id || event.ref || `${event.label}-${index}`}>
            <time>{plain(event.date_label || event.when || event.time || 'Undated').slice(0, 16)}</time>
            <i />
            <div>
              <p>{sentence(event.label, 190)}</p>
              <span>{plain(event.source || event.integration || 'Grounded source')}{event.ref ? ` · ${event.ref}` : ''}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SourceCoverage({ coverage, sourceMix }) {
  const sources = (sourceMix.length ? sourceMix : coverage)
    .map((source) => ({ name: source.integration || source.name, total: source.total ?? source.count }))
    .filter((source) => source.name)
    .slice(0, 8);
  if (!sources.length) return null;
  const max = Math.max(...sources.map((source) => number(source.total) || 0), 1);
  return (
    <section className={styles.sourcesSection}>
      <div className={styles.sectionHeading}>
        <span>03</span><div><p>Source coverage</p><h2>Evidence used in this brief</h2></div>
      </div>
      <div className={styles.sourceList}>
        {sources.map((source) => (
          <div key={source.name}>
            <span>{plain(source.name)}</span>
            <i><b style={{ width: `${Math.max(4, ((number(source.total) || 0) / max) * 100)}%` }} /></i>
            <strong>{format(source.total)}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ReportDocument({ report }) {
  const meta = report?.meta || {};
  const spec = report?.spec || {};
  const sections = Array.isArray(spec.sections) ? spec.sections.filter(Boolean) : [];
  const blocks = allBlocks(sections);
  const exec = blocksFor(sections, 'exec-summary').find((block) => block?.text)?.text || '';
  const verdictBlock = blocks.find((block) => block?.role === 'verdict' || block?.headline) || {};
  const verdict = plain(verdictBlock.headline || verdictBlock.title || verdictBlock.text || exec || meta.name);
  const kpis = blocks.filter((block) => block?.kind === 'kpi_row').flatMap((block) => block.kpis || []).filter(Boolean).slice(0, 4);
  const charts = blocks.filter((block) => block?.kind === 'chart' && chartSeries(block).points.length > 1).slice(0, MAX_CHARTS);
  const causal = blocks.find((block) => block?.kind === 'causal_chain');
  const timelineBlock = blocks.find((block) => block?.kind === 'timeline');
  const timeline = Array.isArray(timelineBlock?.events) ? timelineBlock.events.filter(Boolean) : [];
  const sourceMix = blocksFor(sections, 'source-mix').flatMap((block) => chartSeries(block).points.map((point) => ({ integration: point.label, total: point.value })));
  const coverage = Array.isArray(spec?.coverage?.contributed) ? spec.coverage.contributed : [];
  const hypotheses = blocksFor(sections, 'hypotheses').flatMap((block) => block?.items || []).filter(Boolean).slice(0, 3);
  const solutionBlocks = blocksFor(sections, 'solutions').filter((block) => block?.kind === 'prose' && block?.title).slice(0, 2);
  const caveats = blocks.filter((block) => block?.kind === 'caveats').flatMap((block) => block.cards || block.items || []).filter(Boolean).slice(0, 3);
  const date = shortDate(meta.regenerated_at || meta.generated_at);
  const confidence = number(meta.confidence_pct) || 0;

  if (!sections.length) {
    return <div className={styles.empty}>This report is waiting for an investigation to supply grounded evidence.</div>;
  }

  return (
    <article className={styles.document}>
      <header className={styles.hero}>
        <div className={styles.heroArt} aria-hidden="true"><span /><span /><span /></div>
        <div className={styles.heroTop}>
          <span className={styles.brand}><AtmosphorMark size={23} /> <b>ATMOSPHOR</b></span>
          <span className={styles.confidential}>RESEARCH BRIEF · INTERNAL</span>
        </div>
        <div className={styles.heroBody}>
          <p>Initiative research brief <span>·</span> {meta.human_id || 'REPORT'}</p>
          <h1>{plain(meta.name) || 'Untitled investigation'}</h1>
          <div className={styles.heroFooter}>
            <span>Prepared {date}</span><span>Version {meta.version || 1}</span><span>{meta.signals ?? 0} grounded signals</span>
          </div>
        </div>
      </header>

      <section className={styles.thesis}>
        <div className={styles.thesisCopy}>
          <span className={styles.eyebrow}>Executive assessment</span>
          <h2>{sentence(verdict, 460)}</h2>
          {exec && plain(exec) !== verdict ? <p>{sentence(exec, 510)}</p> : null}
        </div>
        <div className={styles.confidencePanel}>
          <ConfidenceMark pct={confidence} />
          <div><span>Evidence confidence</span><strong className={scoreClass(confidence)}>{titleCase(meta.confidence)} confidence</strong><small>Grounded from available workspace evidence.</small></div>
        </div>
      </section>

      <section className={styles.metrics} aria-label="Report metrics">
        {kpis.length ? kpis.map((kpi, index) => <MetricCard key={`${kpi.label}-${index}`} label={kpi.label} value={kpi.value} note={kpi.unit || kpi.delta} tone={kpi.intent === 'bad' ? 'Risk' : (kpi.intent === 'good' ? 'Positive' : '')} />) : [
          <MetricCard key="signals" label="Grounded signals" value={meta.signals ?? 0} note="Used in assessment" />,
          <MetricCard key="impact" label="Impact" value={titleCase(meta.impact)} note="Current assessment" />,
          <MetricCard key="sources" label="Sources" value={coverage.length} note="Contributed tools" />,
          <MetricCard key="version" label="Report version" value={meta.version || 1} note="Evidence snapshot" />,
        ]}
      </section>

      {charts.length ? <section className={styles.analytics}><div className={styles.sectionHeading}><span>Data</span><div><p>Evidence signals</p><h2>Measured patterns</h2></div></div><div className={styles.chartGrid}>{charts.map((block, index) => <ReportChart key={block.id || index} title={block.title || block.sectionTitle} block={block} />)}</div></section> : null}

      <CausalBrief block={causal} verdict={verdict} />

      <div className={styles.detailGrid}>
        <EvidenceTimeline events={timeline} />
        <SourceCoverage coverage={coverage} sourceMix={sourceMix} />
      </div>

      {(hypotheses.length || solutionBlocks.length) ? <section className={styles.decisionSection}>
        <div className={styles.sectionHeading}><span>04</span><div><p>Decision record</p><h2>What to do next</h2></div></div>
        <div className={styles.decisionGrid}>
          {hypotheses.length ? <div><h3>Assessment</h3>{hypotheses.map((item, index) => <article key={`${item.hypothesis}-${index}`}><span>{titleCase(item.assessment || 'possible')}</span><p>{sentence(item.hypothesis, 200)}</p>{item.why ? <small>{sentence(item.why, 180)}</small> : null}</article>)}</div> : null}
          {solutionBlocks.length ? <div><h3>Recommended direction</h3>{solutionBlocks.map((block, index) => <article key={`${block.title}-${index}`}><span>{index === 0 ? 'Priority' : 'Alternative'}</span><p>{sentence(block.title, 200)}</p>{block.text ? <small>{sentence(block.text, 180)}</small> : null}</article>)}</div> : null}
        </div>
      </section> : null}

      <footer className={styles.method}>
        <div><span>Method note</span><p>This brief is a presentation layer over the investigation’s frozen evidence snapshot. It summarizes only sourced records and measured telemetry; raw graph exploration and record inspection remain available in Investigation.</p></div>
        {caveats.length ? <div><span>Limits to keep in view</span><ul>{caveats.map((item, index) => <li key={index}>{sentence(item.body || item.text || item.title, 180)}</li>)}</ul></div> : null}
      </footer>
    </article>
  );
}
