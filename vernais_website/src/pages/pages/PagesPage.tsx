import markup from './pages.markup.html?raw';
import './pages.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Codex — /pages */
export function PagesPage() {
  return <PageShell rootClass="pages-root" markup={markup} background="#000000" footer />;
}
