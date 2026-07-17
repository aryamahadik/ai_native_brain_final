import markup from './contact.markup.html?raw';
import './contact.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Contact — /contact */
export function ContactPage() {
  return <PageShell rootClass="contact-root" markup={markup} background="#000000" footer />;
}
