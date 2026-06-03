'use client';

import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { CHART } from './vizTheme';

const tooltipStyle = {
  contentStyle: {
    background: '#262624',
    border: '1px solid rgba(255,249,237,0.12)',
    borderRadius: 8,
    fontSize: 12,
    color: '#f4f3ee',
  },
  itemStyle: { color: '#f4f3ee' },
};

function Stat({ value, label, danger }) {
  return (
    <div className={`iviz-kpi${danger ? ' iviz-kpi--bad' : ''}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export default function ImpactCharts({ data }) {
  const outcomes = (data.outcomes || []).map((o) => ({
    name: o.label,
    value: o.value,
    key: o.key,
  }));
  const versionRows = (data.by_version || []).map((v) => ({
    name: String(v.version).slice(0, 12),
    failed: v.failure,
    succeeded: v.success,
    failPct: v.failure_pct,
  }));
  const errorRows = (data.top_errors || []).slice(0, 5).map((e) => ({
    name: String(e.message).slice(0, 28),
    count: e.count,
  }));
  const pieColors = { fail: CHART.fail, success: CHART.success, neutral: CHART.neutral };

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
                <Pie data={outcomes} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={58} outerRadius={86} paddingAngle={2} stroke="none">
                  {outcomes.map((e) => (
                    <Cell key={e.key} fill={pieColors[e.key] || CHART.neutral} />
                  ))}
                </Pie>
                <Tooltip {...tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11, color: CHART.muted }} iconType="circle" />
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}

        {versionRows.length > 0 && (
          <div className="iviz-chart-panel">
            <div className="iviz-chart-title">Failure by version</div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={versionRows} layout="vertical" margin={{ left: 4, right: 12, top: 4 }}>
                <CartesianGrid strokeDasharray="2 6" stroke={CHART.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: CHART.muted, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={76} tick={{ fill: CHART.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="failed" name="Failed" stackId="a" fill={CHART.fail} radius={[0, 0, 0, 0]} />
                <Bar dataKey="succeeded" name="Succeeded" stackId="a" fill={CHART.success} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {errorRows.length > 0 && (
          <div className="iviz-chart-panel iviz-chart-panel--wide">
            <div className="iviz-chart-title">Top errors</div>
            <ResponsiveContainer width="100%" height={Math.max(160, errorRows.length * 40)}>
              <BarChart data={errorRows} layout="vertical" margin={{ left: 4, right: 16, top: 4 }}>
                <CartesianGrid strokeDasharray="2 6" stroke={CHART.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: CHART.muted, fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fill: CHART.text, fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="count" name="Count" fill={CHART.accent} radius={[0, 4, 4, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
