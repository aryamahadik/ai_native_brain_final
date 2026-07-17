import markup from './how-it-works.markup.html?raw';
import './how-it-works.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** How it works — /how-it-works */
export function HowItWorksPage() {
  return <PageShell rootClass="how-it-works-root" markup={markup} background="#000000" footer />;
}
