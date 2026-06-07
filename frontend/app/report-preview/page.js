'use client';

/* Dev/verify harness for ReportView — renders the REAL composed ReportSpec fixture
   (frontend/.report-fixture.json) so every renderer is checkable in the browser.
   Not linked in the product nav; this page is the build + verify surface. */

import React, { useState, useEffect } from 'react';
import ReportView from '@/components/report/ReportView';
import InvestigationFlow from '@/components/InvestigationFlow';
import { buildEvidenceCitations } from '@/lib/parseCaseFile';
import fixture from '../../.report-fixture.json';

/* A realistic woven case-file prose spine for the ?lead=0 (woven) preview —
   grounded in the fixture's own content (v2.2.1v / promo-code / checkout) and
   shaped like a real RJR answer: lead → ## What happened → ## Measured impact
   → ## Verdict, with inline (F#)/(E#) citations the Flow turns into chips. */
const PREVIEW_PROSE = `Checkouts started dropping the moment v2.2.1v shipped — its refactored promo-code validation began rejecting valid codes at the final step (F1), and the failure rate climbed sharply across the affected releases.

## What happened
The regression landed with the v2.2.1v deploy and the first failed checkouts appear minutes later (F2). Event volume confirms the spike begins at the deploy and holds through the window, isolating the change to the promo-validation path (E3).

## Measured impact
The checkout success rate fell well below baseline and a large share of sessions hit the failed-promo outcome (E4). The grouped view shows the failures concentrated on v2.2.1v rather than spread across releases, and the top errors all trace to the promo step (F5).

## Verdict
The refactored promo-code validation in v2.2.1v is the grounded cause of the checkout failures (F1). Rolling back the validation change and re-testing the promo path is the fastest way to restore the success rate.`;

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
  // `?lead=0` previews the CHAT mode (leadWithProse=false): the redundant prose
  // verdict/TL;DR sections are suppressed, the report leads with the template.
  // Read the param AFTER mount (in an effect) so SSR + first client render agree
  // (window is undefined during SSR) — otherwise the flag is stuck false.
  const [lead0, setLead0] = useState(false);
  useEffect(() => {
    setLead0(new URLSearchParams(window.location.search).get('lead') === '0');
  }, []);

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 'var(--s-7) var(--s-6) var(--s-9)' }}>
      <div
        style={{
          marginBottom: 'var(--s-5)',
          paddingBottom: 'var(--s-3)',
          borderBottom: '1px solid var(--hairline)',
        }}
      >
        <div className="eyebrow">Dev preview{lead0 ? ' · chat mode (lead=0)' : ''}</div>
        <h1 style={{ fontSize: 'var(--t-title)', fontWeight: 600, letterSpacing: '-0.02em', margin: '4px 0 0' }}>
          ReportView · fixture
        </h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 'var(--t-sm)', margin: '6px 0 0' }}>
          {(fixture?.sections?.length ?? 0)} sections · archetype “{fixture?.archetype}”
          {lead0 ? ' · leadWithProse=false' : ''}
        </p>
      </div>

      <Boundary>
        {lead0 ? (
          /* Woven mode: the ONE flow the chat renders for an RJR + report —
             prose spine + report visuals inline + the full-breakdown toggle.
             Constrained to the REAL narrow chat measure so the preview matches
             what a user sees in the chat column. */
          <div style={{ maxWidth: 720, margin: '0 auto' }}>
            <InvestigationFlow
              result={{ ...fixture, answer: PREVIEW_PROSE }}
              report={fixture}
              content={PREVIEW_PROSE}
              shown={PREVIEW_PROSE}
              typing={false}
              citations={buildEvidenceCitations(fixture)}
              onOpenCitation={(nodeIdOrRef, ref) => console.log('cite', ref || nodeIdOrRef, '→', nodeIdOrRef)}
            />
          </div>
        ) : (
          <ReportView
            report={fixture}
            result={fixture}
            leadWithProse
            onOpenCitation={(x, ref) => console.log('cite', ref || x, '→', x)}
          />
        )}
      </Boundary>
    </div>
  );
}
