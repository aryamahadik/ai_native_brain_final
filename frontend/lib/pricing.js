/* Pricing visibility for the PRODUCT.

   The marketing site does the same thing a simpler way — its prices are static markup, so the
   text there just says "Coming soon" (vernais_website/src/pages/pricing/pricing.markup.html) with
   no flag to forget on a deploy. Here the prices come from the billing API and are rendered
   conditionally, so a flag is the natural fit.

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
