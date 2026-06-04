'use client';

import {
  parseCaseFile,
  tokenizeProse,
  splitParagraphs,
} from '@/lib/parseCaseFile';
import './InvestigationAnswer.css';

function CiteChip({ id, citations, onOpenCitation }) {
  const meta = citations?.[id];
  const clickable = !!(meta?.node_id && onOpenCitation);
  const kind = id.startsWith('E') ? 'telemetry' : 'fact';
  return (
    <span
      className={`case-cite case-cite--${kind}${clickable ? ' case-cite--click' : ''}`}
      onClick={clickable ? () => onOpenCitation(meta) : undefined}
      onKeyDown={clickable ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenCitation(meta); }
      } : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      title={meta?.claim || id}
    >
      {id}
    </span>
  );
}

function WhenChip({ text }) {
  return <time className="case-when">{text}</time>;
}

function RichParagraph({ text, citations, onOpenCitation }) {
  const tokens = tokenizeProse(text);
  return (
    <p className="case-p">
      {tokens.map((tok, i) => {
        if (tok.kind === 'text') return <span key={i}>{tok.value}</span>;
        if (tok.kind === 'bold') return <strong key={i}>{tok.value}</strong>;
        if (tok.kind === 'when') return <WhenChip key={i} text={tok.value} />;
        if (tok.kind === 'cite') {
          return (
            <CiteChip
              key={i}
              id={tok.id}
              citations={citations}
              onOpenCitation={onOpenCitation}
            />
          );
        }
        return null;
      })}
    </p>
  );
}

function ProseBlock({ text, citations, onOpenCitation }) {
  return splitParagraphs(text).map((para, i) => (
    <RichParagraph key={i} text={para} citations={citations} onOpenCitation={onOpenCitation} />
  ));
}

function CaseBody({ content, citations, onOpenCitation }) {
  const parsed = parseCaseFile(content);

  if (!parsed.hasSections) {
    return (
      <ProseBlock
        text={parsed.lead || content}
        citations={citations}
        onOpenCitation={onOpenCitation}
      />
    );
  }

  return (
    <>
      {parsed.lead && (
        <div className="case-lead">
          <ProseBlock text={parsed.lead} citations={citations} onOpenCitation={onOpenCitation} />
        </div>
      )}
      {parsed.happened && (
        <section className="case-section">
          <h2 className="case-heading">What happened</h2>
          <div className="case-section-body">
            <ProseBlock text={parsed.happened} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
      {parsed.impact && (
        <section className="case-section">
          <h2 className="case-heading">Measured impact</h2>
          <div className="case-section-body case-section-body--impact">
            <ProseBlock text={parsed.impact} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
      {parsed.verdict && (
        <section className="case-verdict">
          <h2 className="case-heading">Verdict</h2>
          <div className="case-verdict-body">
            <ProseBlock text={parsed.verdict} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
    </>
  );
}

/** Premium chat answer — live cite/time styling while typewriter reveals text. */
export default function InvestigationAnswer({ content, citations, onOpenCitation, typing = false }) {
  return (
    <div className={`case-file${typing ? ' case-file--streaming' : ''}`}>
      <CaseBody content={content} citations={citations} onOpenCitation={onOpenCitation} />
      {typing && <span className="streaming-cursor" />}
    </div>
  );
}
