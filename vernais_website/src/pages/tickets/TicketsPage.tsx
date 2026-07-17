import markup from './tickets.markup.html?raw';
import './tickets.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Forge — /tickets */
export function TicketsPage() {
  return <PageShell rootClass="tickets-root" markup={markup} background="#000000" footer />;
}
