import markup from './integrations.markup.html?raw';
import './integrations.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Internal tool integrations — /integrations */
export function IntegrationsPage() {
  return <PageShell rootClass="integrations-root" markup={markup} background="#000000" footer />;
}
