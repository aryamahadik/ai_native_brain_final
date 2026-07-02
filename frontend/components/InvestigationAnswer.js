'use client';

import {
  parseCaseFile,
  tokenizeProse,
  splitParagraphs,
} from '@/lib/parseCaseFile';

function CiteChip({ id, citations, onOpenCitation }) {
  const meta = citations?.[id];
  const clickable = !!(meta?.node_id && onOpenCitation);
  const kind = id.startsWith('E') ? 'telemetry' : 'fact';
  return (
    <span
      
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
  return <time >{text}</time>;
}

function RichParagraph({ text, citations, onOpenCitation }) {
  const tokens = tokenizeProse(text);
  return (
    <p >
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
        <div >
          <ProseBlock text={parsed.lead} citations={citations} onOpenCitation={onOpenCitation} />
        </div>
      )}
      {parsed.happened && (
        <section >
          <h2 >What happened</h2>
          <div >
            <ProseBlock text={parsed.happened} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
      {parsed.impact && (
        <section >
          <h2 >Measured impact</h2>
          <div >
            <ProseBlock text={parsed.impact} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
      {parsed.verdict && (
        <section >
          <h2 >Verdict</h2>
          <div >
            <ProseBlock text={parsed.verdict} citations={citations} onOpenCitation={onOpenCitation} />
          </div>
        </section>
      )}
    </>
  );
}

export default function InvestigationAnswer({ content, citations, onOpenCitation, typing = false }) {
  return (
    <div >
      <CaseBody content={content} citations={citations} onOpenCitation={onOpenCitation} />
      {typing && <span  />}
    </div>
  );
}
