"use client";

// Brand mark for the model picker — official simple-icons geometry from
// lib/providerLogos.js, tinted the company's ORIGINAL brand color via the
// .auic-mlogo--<slug> classes in app/styles/aichat.css (theme-aware).
import { getProviderLogo } from "@/lib/providerLogos";

export function ModelLogo({ id, size = 15 }: { id: string; size?: number }) {
  const logo = getProviderLogo(id);
  if (!logo) return null;
  return (
    <span
      className={`auic-mlogo auic-mlogo--${logo.slug}`}
      aria-hidden
      dangerouslySetInnerHTML={{
        // INLINE color (via the per-slug --mlogo var) — cmdk's CommandItem paints
        // descendant svgs text-muted-foreground, which greyed the brand marks; an
        // inline style is the one thing no utility class can override.
        __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${logo.vb}" width="${size}" height="${size}" style="color:var(--mlogo,currentColor)">${logo.body}</svg>`,
      }}
    />
  );
}
