import markup from './virtual-meet.markup.html?raw';
import './virtual-meet.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Beam — /virtual-meet */
export function VirtualMeetPage() {
  return <PageShell rootClass="virtual-meet-root" markup={markup} background="#000000" footer />;
}
