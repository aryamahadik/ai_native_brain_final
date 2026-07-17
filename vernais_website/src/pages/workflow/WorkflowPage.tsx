import markup from './workflow.markup.html?raw';
import './workflow.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** The Workflow — /workflow */
export function WorkflowPage() {
  return <PageShell rootClass="workflow-root" markup={markup} background="#000000" footer />;
}
