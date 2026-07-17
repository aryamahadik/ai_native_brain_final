import markup from './terms.markup.html?raw';
import '@/styles/legal.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Terms of Service — /terms */
export function TermsPage() {
  return <PageShell rootClass="legal-root" markup={markup} background="#ffffff" footer />;
}
