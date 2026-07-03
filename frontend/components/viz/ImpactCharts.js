'use client';

import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { chartPalette, withAlpha } from './vizTheme';
import './ImpactCharts.css';

function tooltipProps(c) {
  return {
    cursor: { fill: withAlpha(c.muted, 0.08) },
    contentStyle: {
      background: c.panel,
      border: `1px solid ${c.border}`,
      borderRadius: 11,
      fontSize: 12,
      color: c.text,
      boxShadow: '0 8px 24px rgba(0,0,0,.28)',
      padding: '8px 12px',
    },
    labelStyle: { color: c.muted, fontSize: 11, marginBottom: 2 },
    itemStyle: { color: c.text },
  };
}

function Stat({ value, label, danger }) {
  return (
    <div className={`iviz-kpi${danger ? ' iviz-kpi--bad' : ''}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export default function ImpactCharts({ data }) {
  // Phase 1 / FIX 2 — empty-data guards: never render skeleton charts. Null data → nothing;
  // all-zero series are dropped so bare axes can't ship (doctrine 15.2: real values or nothing).
  if (!data || !(data.total_events > 0)) return null;
  const outcomes = (data.outcomes || [])
    .filter((o) => (o?.value || 0) > 0)
    .map((o) => ({ name: o.label, value: o.value, key: o.key }));
  const versionRows = (data.by_version || [])
    .filter((v) => ((v?.failure || 0) + (v?.success || 0)) > 0)
    .map((v) => ({
      name: String(v.version).slice(0, 12),
      failed: v.failure,
      succeeded: v.success,
      failPct: v.failure_pct,
    }));
  const errorRows = (data.top_errors || [])
    .filter((e) => (e?.count || 0) > 0)
    .slice(0, 5)
    .map((e) => ({ name: String(e.message).slice(0, 28), count: e.count }));
  // per-integration outcome split (success/failure/neutral stacked per tool)
  const integRows = (data.by_integration_outcome || [])
    .filter((v) => (v?.total || 0) > 0)
    .slice(0, 8)
    .map((v) => ({
      name: String(v.integration).slice(0, 14),
      failed: v.failure || 0, succeeded: v.success || 0, neutral: v.neutral || 0,
    }));
  // successful-event types (Purchase / Add to Cart / …)
  const successRows = (data.success_by_name || [])
    .filter((e) => (e?.count || 0) > 0)
    .slice(0, 6)
    .map((e) => ({ name: String(e.name).slice(0, 24), count: e.count }));
  const c = chartPalette();
  const tip = tooltipProps(c);
  const pieColors = { fail: c.fail, success: c.success, neutral: c.neutral };

  return (
    <div className="iviz-charts">
      <div className="iviz-kpi-row">
        <Stat value={data.total_events} label="events" />
        <Stat value={data.distinct_actors} label="users" />
        <Stat value={data.failure_actor_count} label="failed users" danger />
      </div>

      <div className="iviz-chart-grid">
        {outcomes.length > 0 && (
          <div className="iviz-chart-panel">
            <div className="iviz-chart-title">Outcome split</div>
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={outcomes} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={58} outerRadius={86} paddingAngle={2} stroke={c.canvas} strokeWidth={2}>
                  {outcomes.map((e) => (
                    <Cell key={e.key} fill={pieColors[e.key] || c.neutral} />
                  ))}
                </Pie>
                <Tooltip {...tip} />
                {/* values-or-nothing (doctrine 15.2): every legend label carries its real count -
                    the donut alone showed labels with values only on hover */}
                <Legend
                  wrapperStyle={{ fontSize: 11, color: c.muted }}
                  iconType="circle"
                  iconSize={8}
                  formatter={(name) => {
                    const o = outcomes.find((x) => x.name === name);
                    return o ? `${name} — ${Number(o.value).toLocaleString()}` : name;
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}

        {versionRows.length > 0 && (
          <div className="iviz-chart-panel">
            <div className="iviz-chart-title">Failure by version</div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={versionRows} layout="vertical" margin={{ left: 4, right: 12, top: 4 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={c.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={76} tick={{ fill: c.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} />
                <Bar dataKey="failed" name="Failed" stackId="a" fill={c.fail} radius={[0, 0, 0, 0]} />
                <Bar dataKey="succeeded" name="Succeeded" stackId="a" fill={c.success} radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {errorRows.length > 0 && (
          <div className="iviz-chart-panel iviz-chart-panel--wide">
            <div className="iviz-chart-title">Top errors</div>
            <ResponsiveContainer width="100%" height={Math.max(160, errorRows.length * 40)}>
              <BarChart data={errorRows} layout="vertical" margin={{ left: 4, right: 16, top: 4 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={c.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fill: c.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} />
                <Bar dataKey="count" name="Count" fill={c.accent} radius={[0, 3, 3, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {integRows.length > 0 && (
          <div className="iviz-chart-panel iviz-chart-panel--wide">
            <div className="iviz-chart-title">Outcomes by integration</div>
            <ResponsiveContainer width="100%" height={Math.max(170, integRows.length * 34)}>
              <BarChart data={integRows} layout="vertical" margin={{ left: 4, right: 16, top: 4 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={c.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={90} tick={{ fill: c.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} />
                <Legend wrapperStyle={{ fontSize: 11, color: c.muted }} iconType="circle" iconSize={8} />
                <Bar dataKey="failed" name="Failed" stackId="o" fill={c.fail} barSize={15} />
                <Bar dataKey="succeeded" name="Succeeded" stackId="o" fill={c.success} barSize={15} />
                <Bar dataKey="neutral" name="Neutral" stackId="o" fill={c.neutral} radius={[0, 3, 3, 0]} barSize={15} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {successRows.length > 0 && (
          <div className="iviz-chart-panel">
            <div className="iviz-chart-title">Successful event types</div>
            <ResponsiveContainer width="100%" height={Math.max(160, successRows.length * 36)}>
              <BarChart data={successRows} layout="vertical" margin={{ left: 4, right: 16, top: 4 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={c.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: c.axis, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={110} tick={{ fill: c.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tip} />
                <Bar dataKey="count" name="Successes" fill={c.success} radius={[0, 3, 3, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
