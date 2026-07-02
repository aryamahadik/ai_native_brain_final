'use client';
import React from 'react';

export function Table({ flush = false, mini = false, columns, rows, rowKey, className = '', children, ...rest }) {
  const cls = ['tbl', flush && 'tbl--flush', mini && 'tbl--mini', className].filter(Boolean).join(' ');
  if (columns) {
    return (
      <table  {...rest}>
        <thead>
          <tr>{columns.map((c) => <th key={c.key} >{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {(rows || []).map((row, i) => (
            <tr key={rowKey ? row[rowKey] : i}>
              {columns.map((c) => (
                <td key={c.key} >
                  {c.render ? c.render(row) : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return <table  {...rest}>{children}</table>;
}

export function ActTable({ className = '', children, ...rest }) {
  return <table  {...rest}>{children}</table>;
}

export default Table;
