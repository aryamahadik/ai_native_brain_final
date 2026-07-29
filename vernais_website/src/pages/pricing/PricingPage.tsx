import markup from './pricing.markup.html?raw';
import './pricing.css';
import { PageShell } from '@/components/PageShell/PageShell';

/** Pricing — /pricing */
export function PricingPage() {
  return <PageShell rootClass="pricing-root" markup={markup} background="#000000" footer />;
}
