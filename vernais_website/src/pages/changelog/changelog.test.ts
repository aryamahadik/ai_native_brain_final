import { describe, it, expect } from 'vitest';
import { RELEASES, KIND_LABEL, KIND_ORDER, TOTAL_CHANGES } from './changelog.data';

/** Visible strings a reader actually sees. Code comments are exempt. */
function visibleStrings(): { where: string; value: string }[] {
  const out: { where: string; value: string }[] = [];
  for (const r of RELEASES) {
    out.push({ where: `${r.id} title`, value: r.title });
    out.push({ where: `${r.id} summary`, value: r.summary });
    out.push({ where: `${r.id} date`, value: r.date });
    out.push({ where: `${r.id} short`, value: r.short });
    for (const item of r.items) {
      out.push({ where: `${r.id} "${item.lead}" lead`, value: item.lead });
      out.push({ where: `${r.id} "${item.lead}" text`, value: item.text });
    }
  }
  return out;
}

describe('changelog data', () => {
  it('has unique, anchor-safe release ids', () => {
    const ids = RELEASES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, `${id} is not URL-fragment safe`).toMatch(/^[a-z0-9-]+$/);
  });

  it('is ordered newest first', () => {
    const dates = RELEASES.map((r) => Date.parse(r.iso));
    for (const d of dates) expect(Number.isNaN(d)).toBe(false);
    expect([...dates].sort((a, b) => b - a)).toEqual(dates);
  });

  it('every release has a title, a summary and at least one item', () => {
    for (const r of RELEASES) {
      expect(r.title.length, `${r.id} title`).toBeGreaterThan(0);
      expect(r.summary.length, `${r.id} summary`).toBeGreaterThan(0);
      expect(r.items.length, `${r.id} items`).toBeGreaterThan(0);
    }
  });

  it('every item uses a known kind and has both a lead and text', () => {
    for (const r of RELEASES) {
      for (const item of r.items) {
        expect(KIND_ORDER, `${r.id} kind`).toContain(item.kind);
        expect(item.lead.length, `${r.id} lead`).toBeGreaterThan(0);
        expect(item.text.length, `${r.id} text`).toBeGreaterThan(0);
      }
    }
  });

  it('item leads are unique within a release (they are React keys)', () => {
    for (const r of RELEASES) {
      const leads = r.items.map((i) => i.lead);
      expect(new Set(leads).size, `${r.id} has duplicate leads`).toBe(leads.length);
    }
  });

  it('visible copy contains no dashes (site copy rule)', () => {
    // em dash, en dash, or a spaced hyphen. Compound hyphens (first-party) are allowed.
    const dash = /[—–]|\s-\s/;
    for (const { where, value } of visibleStrings()) {
      expect(dash.test(value), `${where} has a dash: ${value}`).toBe(false);
    }
  });

  it('exposes a label for every kind it renders', () => {
    for (const kind of KIND_ORDER) expect(KIND_LABEL[kind]?.length).toBeGreaterThan(0);
  });

  it('TOTAL_CHANGES matches the item count', () => {
    expect(TOTAL_CHANGES).toBe(RELEASES.reduce((n, r) => n + r.items.length, 0));
  });
});
