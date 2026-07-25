"use client";

/* The integration brand mark, for use inside the chat (`.auic`).

   Marks come from `lib/integrationLogos` — THE bundled source of truth for all 18
   integrations (local inline SVG, no CDN, no favicon raster). It carries the `.brandlogo`
   class + `data-brand` so the app's existing per-theme colour rules for the mono marks
   (atmosphor.css `.brandlogo[data-brand="github"]` …) apply here unchanged; polychrome
   marks ship their own colours.

   Returns null — never a letter chip, never a guessed logo — when the name is not one of
   the 18. Callers keep their own text-only fallback for that case. */

import { useId, useMemo } from "react";
import { getLogo } from "@/lib/integrationLogos";

export function IntegrationLogo({
  name,
  size = 14,
  className,
}: {
  name?: string | null;
  size?: number;
  className?: string;
}) {
  const logo = getLogo(name);
  const rawId = useId();

  // Polychrome marks (jira/confluence/teams) reference <linearGradient> by a STATIC id;
  // two copies on one page collide and one loses its fills. Namespace per instance —
  // useId is SSR-stable, so no hydration mismatch. (Same fix as atmos-ui BrandLogo.)
  const body = useMemo(() => {
    if (!logo) return "";
    if (logo.body.indexOf("url(#") === -1) return logo.body;
    const uid = "auil" + String(rawId).replace(/[^a-zA-Z0-9]/g, "");
    return logo.body
      .replace(/id="/g, `id="${uid}-`)
      .replace(/url\(#/g, `url(#${uid}-`);
  }, [logo, rawId]);

  if (!logo) return null;

  // `scale` is the measured optical normalisation baked into the logo table — dense
  // marks are eased down so every brand carries the same weight at the same `size`.
  const px = Math.round(size * logo.scale);
  return (
    <span
      className={["brandlogo", "aui-ilogo", className].filter(Boolean).join(" ")}
      data-brand={logo.slug}
      style={{ width: size, height: size }}
      aria-hidden
      dangerouslySetInnerHTML={{
        __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${logo.vb}" width="${px}" height="${px}" focusable="false" preserveAspectRatio="xMidYMid meet">${body}</svg>`,
      }}
    />
  );
}
