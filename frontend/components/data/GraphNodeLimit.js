'use client';

// "Max nodes" control for the Data → Validation graph. Lets the PM choose how many
// nodes the graph draws: All (the whole corpus — the backend GRAPH_MAX_NODES safety
// valve is the only ceiling), a preset (100 / 500 / 1,000 / 2,500 / 5,000 / 10,000),
// or a Custom number. Controlled: (mode, fixed) up, onChange('all') | onChange('fixed', n) down.

import { useEffect, useState } from 'react';
import { Select, Input, Button } from '@/components/atmos-ui';

// Presets are always offered (even when the corpus is smaller — asking for more than
// exists just draws everything). "All" and "Custom…" bookend them.
const PRESETS = [100, 500, 1000, 2500, 5000, 10000];

export default function GraphNodeLimit({ nodesTotal = 0, mode = 'fixed', fixed = 5000, onChange }) {
  const [customOpen, setCustomOpen] = useState(false);
  const [draft, setDraft] = useState(String(fixed || 1000));

  // keep the draft in sync if the fixed value changes from outside while the input is closed
  useEffect(() => { if (!customOpen) setDraft(String(fixed || 1000)); }, [fixed, customOpen]);

  // which Select row reads as "current": All, a matching preset, or Custom
  const cur = mode === 'all' ? 'all' : (PRESETS.includes(fixed) ? String(fixed) : 'custom');

  const options = [
    { value: 'all', label: nodesTotal ? `All · ${nodesTotal.toLocaleString()}` : 'All nodes' },
    ...PRESETS.map((p) => ({ value: String(p), label: `${p.toLocaleString()} nodes` })),
    { value: 'custom', label: cur === 'custom' ? `Custom · ${Number(fixed).toLocaleString()}` : 'Custom…' },
  ];

  const pick = (v) => {
    if (v === 'all') { setCustomOpen(false); onChange?.('all'); return; }
    if (v === 'custom') { setDraft(String(fixed || 1000)); setCustomOpen(true); return; }
    setCustomOpen(false);
    onChange?.('fixed', Number(v));
  };

  const applyCustom = () => {
    const n = Math.max(1, Math.min(1_000_000, Math.round(Number(draft) || 0)));
    if (!n) return;
    setCustomOpen(false);
    onChange?.('fixed', n);
  };

  return (
    <span className="dg-limit">
      <Select
        sm
        value={cur}
        onChange={pick}
        options={options}
        search={false}
        width={148}
        aria-label="Maximum nodes to draw"
      />
      {customOpen && (
        <span className="dg-limit__custom">
          <Input
            type="number" min={1} max={1000000} value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applyCustom(); }}
            className="dg-limit__input" autoFocus aria-label="Custom node count"
          />
          <Button size="sm" onClick={applyCustom}>Apply</Button>
        </span>
      )}
    </span>
  );
}
