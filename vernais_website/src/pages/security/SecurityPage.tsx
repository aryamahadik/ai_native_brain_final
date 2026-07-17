import { useEffect } from 'react';
import markup from './security.markup.html?raw';
import './security.css';
import { PageShell } from '@/components/PageShell/PageShell';
import { initSecurity } from './initSecurity';

/** Security & Compliance — trust-architecture page, receipt-motif editorial. */
export function SecurityPage() {
  useEffect(() => {
    initSecurity();
  }, []);
  return <PageShell rootClass="security-root" markup={markup} background="#000000" footer />;
}
