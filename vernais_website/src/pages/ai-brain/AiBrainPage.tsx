import markup from './ai-brain.markup.html?raw';
import './ai-brain.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** AI Brain — /ai-brain */
export function AiBrainPage() {
  return <PageShell rootClass="ai-brain-root" markup={markup} background="#000000" footer />;
}
