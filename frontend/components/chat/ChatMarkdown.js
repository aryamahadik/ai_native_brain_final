'use client';

import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';

// Premium markdown renderer for chat answers: full GFM (tables, lists, task lists,
// strikethrough, autolinks), themed inline code, and code blocks with a language
// label + copy button + syntax highlighting. Highlighting is deferred while the
// message is still streaming (plain mono until done) so long code stays smooth.

function CopyButton({ value }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch { /* clipboard blocked — ignore */ }
  };
  return (
    <button type="button" className="cw-code-copy" onClick={copy} aria-label="Copy code">
      {copied ? (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m20 6-11 11-5-5" /></svg>
          Copied
        </>
      ) : (
        <>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
          Copy
        </>
      )}
    </button>
  );
}

function CodeBlock({ language, value, theme, highlight }) {
  const lang = (language || '').toLowerCase();
  return (
    <div className="cw-code">
      <div className="cw-code-head">
        <span className="cw-code-lang">{lang || 'text'}</span>
        <CopyButton value={value} />
      </div>
      {highlight ? (
        <SyntaxHighlighter
          language={lang || 'text'}
          style={theme === 'light' ? oneLight : oneDark}
          PreTag="div"
          customStyle={{ margin: 0, padding: '14px 16px', background: 'transparent', fontSize: '12.5px', lineHeight: 1.65, overflowX: 'auto' }}
          codeTagProps={{ style: { fontFamily: 'var(--font-mono)', fontSize: '12.5px' } }}
        >
          {value}
        </SyntaxHighlighter>
      ) : (
        <pre className="cw-code-plain"><code>{value}</code></pre>
      )}
    </div>
  );
}

function buildComponents(theme, highlight) {
  return {
    // Block code is wrapped in <pre><code>; handle the whole block here and read the
    // language + text off the child <code> element (react-markdown v9 has no `inline`).
    pre({ children }) {
      const codeEl = Array.isArray(children) ? children[0] : children;
      const cls = codeEl?.props?.className || '';
      const match = /language-(\w+)/.exec(cls);
      const value = String(codeEl?.props?.children ?? '').replace(/\n$/, '');
      return <CodeBlock language={match ? match[1] : ''} value={value} theme={theme} highlight={highlight} />;
    },
    // Only inline code reaches here (block code is consumed by pre() above).
    code({ children, ...rest }) {
      return <code className="cw-icode" {...rest}>{children}</code>;
    },
    a({ children, ...rest }) {
      return <a {...rest} target="_blank" rel="noopener noreferrer" className="cw-md-link">{children}</a>;
    },
    // tables get a horizontal-scroll wrapper so wide tables never break the layout
    table({ children, ...rest }) {
      return <div className="cw-md-tablewrap"><table {...rest}>{children}</table></div>;
    },
  };
}

function ChatMarkdown({ text, theme, streaming }) {
  const components = useMemo(() => buildComponents(theme, !streaming), [theme, streaming]);
  return (
    <div className="cw-md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text || ''}
      </ReactMarkdown>
    </div>
  );
}

export default memo(ChatMarkdown);
