import markup from './live-chat.markup.html?raw';
import './live-chat.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Wire — /live-chat */
export function LiveChatPage() {
  return <PageShell rootClass="live-chat-root" markup={markup} background="#000000" footer />;
}
