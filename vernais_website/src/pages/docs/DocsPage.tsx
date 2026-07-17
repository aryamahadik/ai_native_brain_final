import { useEffect } from 'react';
import markup from './docs.markup.html?raw';
import './docs.css';
import { PageShell } from '@/components/PageShell/PageShell';
import { initDocs } from './initDocs';

/** Documentation — /docs · premium editorial docs (serif hero · nav · article · outline). */
export function DocsPage() {
  useEffect(() => initDocs(), []);
  return <PageShell rootClass="docs-root" markup={markup} background="#0a0a0a" footer />;
}
