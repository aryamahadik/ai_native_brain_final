/* Pricing visibility — the product half of the same switch that governs the marketing site
   (vernais_website/src/pages/pricing/initPricing.ts).

   While everything is free to try, a currency figure anywhere in the app reads as a bill the
   account owes. So every price is replaced by "Coming soon" and nothing else changes: plans,
   capacity, limits, meters and the picker all keep working exactly as they do today. Flip the
   flag when pricing is announced and the real figures come back with no code change.

   NEXT_PUBLIC_* is substituted at BUILD time by Next, so this must stay a literal static member
   expression — `process.env[name]` would not be replaced. That also means a running dev server
   does not pick up an .env edit until it is restarted. */
const _raw = String(process.env.NEXT_PUBLIC_PRICING_VISIBLE ?? '0').trim().toLowerCase();

export const PRICING_VISIBLE = _raw === '1' || _raw === 'true' || _raw === 'on' || _raw === 'yes';

/** What stands in for a price while pricing is hidden. */
export const PRICE_SOON = 'Coming soon';

export default PRICING_VISIBLE;
