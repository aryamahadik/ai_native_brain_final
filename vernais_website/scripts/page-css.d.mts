/**
 * Types for the CSS-resolution helpers the prerenderer and its test share.
 *
 * The implementation is plain `.mjs` because `scripts/` runs under bare node with no build step, but
 * the test imports it from TypeScript — so without these declarations both functions arrive as
 * `unknown` and every use of them is a type error. Sits beside the module (`.d.mts` for a `.mjs`
 * import), which is how TypeScript finds it regardless of tsconfig's `include`.
 */
export interface ViteManifestEntry {
  file: string;
  name?: string;
  src?: string;
  css?: string[];
  imports?: string[];
  isDynamicEntry?: boolean;
}

export type ViteManifest = Record<string, ViteManifestEntry>;

/** Stylesheets a module needs at first paint: its own plus its static imports'. */
export function cssHrefs(moduleKey: string, manifest: ViteManifest, seen?: Set<string>): string[];

/** route pattern → page module key, parsed from the registry source. */
export function routeModules(manifest: ViteManifest, root: string): Map<string, string>;
