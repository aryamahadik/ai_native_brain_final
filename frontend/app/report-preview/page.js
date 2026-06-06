'use client';

/* Dev/verify harness for ReportView — renders the REAL composed ReportSpec fixture
   (frontend/.report-fixture.json) so every renderer is checkable in the browser.
   Not linked in the product nav; this page is the build + verify surface. */

import React from 'react';
import ReportView from '@/components/report/ReportView';
import fixture from '../../.report-fixture.json';

class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null, info: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { this.setState({ err, info }); console.error('REPORTVIEW ERROR', err, info); }
  render() {
    if (this.state.err) {
      return (
        <pre id="__rperr" style={{ whiteSpace: 'pre-wrap', color: '#e8503a', fontSize: 12, padding: 16, background: 'rgba(255,80,60,0.06)', border: '1px solid #e8503a', borderRadius: 8, overflowX: 'auto' }}>
          {String((this.state.err && this.state.err.stack) || this.state.err)}
          {'\n\n--- component stack ---'}
          {this.state.info && this.state.info.componentStack}
        </pre>
      );
    }
    return this.props.children;
  }
}

export default function ReportPreviewPage() {
  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 'var(--s-7) var(--s-6) var(--s-9)' }}>
      <div
        style={{
          marginBottom: 'var(--s-5)',
          paddingBottom: 'var(--s-3)',
          borderBottom: '1px solid var(--hairline)',
        }}
      >
        <div className="eyebrow">Dev preview</div>
        <h1 style={{ fontSize: 'var(--t-title)', fontWeight: 600, letterSpacing: '-0.02em', margin: '4px 0 0' }}>
          ReportView · fixture
        </h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 'var(--t-sm)', margin: '6px 0 0' }}>
          {(fixture?.sections?.length ?? 0)} sections · archetype “{fixture?.archetype}”
        </p>
      </div>

      <Boundary>
        <ReportView
          report={fixture}
          result={fixture}
          onOpenCitation={(x, ref) => console.log('cite', ref || x, '→', x)}
        />
      </Boundary>
    </div>
  );
}
