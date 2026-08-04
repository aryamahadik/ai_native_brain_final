import markup from './corvex.markup.html?raw';
import './corvex.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Corvex — /corvex (was "AI Brain", /ai-brain; Caddy 301s the old path). */
export function CorvexPage() {
  return <PageShell rootClass="corvex-root" markup={markup} background="#000000" footer />;
}
