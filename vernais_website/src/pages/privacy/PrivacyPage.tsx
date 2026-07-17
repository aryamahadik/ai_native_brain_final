import markup from './privacy.markup.html?raw';
import '@/styles/legal.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Privacy Policy — /privacy */
export function PrivacyPage() {
  return <PageShell rootClass="legal-root" markup={markup} background="#ffffff" footer />;
}
