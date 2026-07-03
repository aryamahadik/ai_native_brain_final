'use client';
// Table — `.tbl` (atmosphor.css). Hairline rows (NO zebra), mono uppercase micro
// headers, mono IDs/timestamps, status dots, row hover. `--flush` edge-to-edge,
// `--mini` compact. Compose thead/tbody as children, OR pass columns+rows for a
// data-driven table. ActTable = the framed `.atbl` variant.
//   columns: [{ key, label, align:'right', mono, render:(row)=>node }]
import React from 'react';

export function Table({ flush = false, mini = false, columns, rows, rowKey, className = '', children, ...rest }) {
  const cls = ['tbl', flush && 'tbl--flush', mini && 'tbl--mini', className].filter(Boolean).join(' ');
  if (columns) {
    return (
      <table className={cls} {...rest}>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} className={c.align === 'right' ? 'td-right' : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {(rows || []).map((row, i) => (
            <tr key={rowKey ? row[rowKey] : i}>
              {columns.map((c) => (
                <td key={c.key} className={[c.mono && 'mono', c.align === 'right' && 'td-right'].filter(Boolean).join(' ') || undefined}>
                  {c.render ? c.render(row) : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return <table className={cls} {...rest}>{children}</table>;
}

export function ActTable({ className = '', children, ...rest }) {
  return <table className={['atbl', className].filter(Boolean).join(' ')} {...rest}>{children}</table>;
}

export default Table;
