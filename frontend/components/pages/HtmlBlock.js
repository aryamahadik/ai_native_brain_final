'use client';

/* HtmlBlock — an HTML artifact living on a page, rendered as itself.
 *
 * THE BLOCK IS A REFERENCE. It holds `artifact_id` and a title; the document lives in
 * `page_html_artifacts` (pages/html_artifacts.py explains why it must not sit on the block:
 * every save copies the whole block array into a revision, and the Yjs relay ships every
 * non-`text` key as a whole value on each update).
 *
 * IT DOES NOT RUN ON PAGE OPEN, and that is a decision, not an oversight. Unlike the chat — where
 * the person looking at the artifact is the person who just asked for it — a page is SHARED: the
 * author is usually not the viewer. Nothing should start executing because someone clicked a page
 * in a list, and a busy-loop in a shared document would otherwise freeze every viewer's tab (a
 * srcdoc frame shares the parent's process). So it shows a poster with an explicit Run.
 *
 * All isolation lives in HtmlArtifactFrame — one component, one srcDoc, one place to audit.
 */

import { useEffect, useState } from 'react';
import HtmlArtifactFrame from '@/components/common/HtmlArtifactFrame';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export default function HtmlBlock({ block }) {
  const aid = block?.artifact_id || '';
  const [html, setHtml] = useState('');
  const [state, setState] = useState(aid ? 'loading' : 'missing');

  useEffect(() => {
    if (!aid) {
      setState('missing');
      return undefined;
    }
    let alive = true;
    setState('loading');
    fetch(`${API_BASE}/api/pages/html-artifact/${encodeURIComponent(aid)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!alive) return;
        if (d?.ok && d.artifact?.html) {
          setHtml(d.artifact.html);
          setState('ready');
        } else setState('missing');
      })
      .catch(() => {
        if (alive) setState('error');
      });
    return () => { alive = false; };
  }, [aid]);

  if (state === 'loading') {
    return <div className="hart hart--empty" style={{ margin: '6px 0' }}>Loading the page…</div>;
  }
  if (state !== 'ready') {
    // An artifact_id that resolves to nothing: a duplicate whose clone failed (store.duplicate_page
    // deliberately BLANKS the reference rather than pointing the copy at the original), or a row
    // removed. Say so rather than rendering an empty frame.
    return (
      <div className="hart hart--empty" style={{ margin: '6px 0' }}>
        {state === 'error' ? 'This page could not be loaded.' : 'This page is no longer available.'}
      </div>
    );
  }
  return (
    <div style={{ margin: '6px 0' }}>
      <HtmlArtifactFrame
        html={html}
        title={block?.title || 'Web page'}
        autoRun={false}
        height={block?.height || 0}
        minHeight={280}
      />
    </div>
  );
}
