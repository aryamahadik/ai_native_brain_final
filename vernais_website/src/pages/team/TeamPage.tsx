import markup from './team.markup.html?raw';
import './team.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Founding team — /team */
export function TeamPage() {
  return <PageShell rootClass="team-root" markup={markup} background="#000000" footer />;
}
