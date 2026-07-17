import { useEffect } from 'react';
import markup from './pricing.markup.html?raw';
import './pricing.css';
import { PageShell } from '@/components/PageShell/PageShell';
import { initPricing } from './initPricing';

/** Pricing — /pricing */
export function PricingPage() {
  useEffect(() => {
    initPricing();
  }, []);
  return <PageShell rootClass="pricing-root" markup={markup} background="#000000" footer />;
}
