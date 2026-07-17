import markup from './external-scraping.markup.html?raw';
import './external-scraping.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Trawl — /external-scraping */
export function ExternalScrapingPage() {
  return (
    <PageShell rootClass="external-scraping-root" markup={markup} background="#000000" footer />
  );
}
