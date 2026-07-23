/**
 * THE single source of truth for AI-MODEL-PROVIDER brand logos (the chat model picker).
 *
 * Deliberately a SIBLING of lib/integrationLogos.js, not an addition to it: that module is the
 * catalog of the 18 CONNECTED INTEGRATIONS, and `isIntegrationLogo()` is used as a predicate for
 * "is this one of our integrations" by components/data/DataBrandLogo.js and lib/kgGraphLogos.js.
 * Adding NVIDIA/DeepSeek there would silently widen that predicate and make a model provider render
 * as though it were a connected data source. Same record shape, same rendering mechanics, separate
 * catalog.
 *
 * Record shape (identical to integrationLogos.js so <ModelLogo> and <BrandLogo> stay interchangeable
 * in spirit):
 *   name  — display name
 *   vb    — the mark's native viewBox; the geometry is NOT re-fitted to a shared box
 *   mono  — true when the geometry is single-colour currentColor, so light/dark drive it per theme
 *   light/dark — the brand colour per theme (mono marks only)
 *   scale — optical normalisation: ink coverage differs per mark, so a dense mark is eased down to
 *           carry the same visual weight as a sparse one at the same `size`
 *   body  — raw official SVG geometry
 *
 * PROVENANCE: geometry is the official mark from the Iconify `simple-icons` set — the same source
 * the 18 integration marks were bundled from — captured locally. Nothing here is redrawn by hand:
 * the previous implementation approximated each mark as a single hand-authored path, which is why
 * they did not look like the real logos.
 */

const LOGOS = {
  // NVIDIA — the "eye" mark. Green #76B900 is the brand's identity; it is unreadable in a neutral ink.
  nvidia: {
    name: 'NVIDIA', vb: '0 0 24 24', mono: true, scale: 1.0,
    light: '#76b900', dark: '#76b900',
    body: '<path fill="currentColor" d="M8.948 8.798v-1.43a7 7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851a3.7 3.7 0 0 1-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6 6 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964a6.5 6.5 0 0 1-1.095-.097v1.325c.3.035.61.062.91.062c3.957 0 6.82-2.023 9.593-4.408c.459.371 2.34 1.263 2.73 1.652c-2.633 2.208-8.772 3.984-12.253 3.984c-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936"/>',
  },
  // DeepSeek — the whale mark. Brand blue #4d6bfe; lifted in dark so it does not sink into the surface.
  deepseek: {
    name: 'DeepSeek', vb: '0 0 24 24', mono: true, scale: 1.0,
    light: '#4d6bfe', dark: '#7d93ff',
    body: '<path fill="currentColor" d="M23.748 4.651c-.254-.124-.364.113-.512.233c-.051.04-.094.09-.137.137c-.372.397-.806.657-1.373.626c-.829-.046-1.537.214-2.163.848c-.133-.782-.575-1.248-1.247-1.548c-.352-.155-.708-.311-.955-.65c-.172-.24-.219-.509-.305-.774c-.055-.16-.11-.323-.293-.35c-.2-.031-.278.136-.356.276c-.313.572-.434 1.202-.422 1.84c.027 1.436.633 2.58 1.838 3.393c.137.094.172.187.129.323c-.082.28-.18.553-.266.833c-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836c.27-.098.094-.433-.778-.428c-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136a9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653c1.857 1.533 3.997 2.284 6.438 2.14c1.482-.085 3.132-.284 4.994-1.86c.47.234.962.328 1.78.398c.629.058 1.235-.031 1.705-.129c.735-.155.684-.836.418-.961c-2.155-1.004-1.682-.595-2.112-.926c1.095-1.295 2.768-3.598 3.284-6.733c.05-.346.115-.834.108-1.114c-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517c.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16c-.39.024-.32.472-.234.763c.09.288.207.487.371.74c.114.167.192.416-.113.603c-.673.416-1.842-.14-1.897-.168c-1.361-.801-2.5-1.86-3.301-3.306c-.775-1.393-1.225-2.888-1.299-4.482c-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774c.868.86 1.525 1.887 2.202 2.89c.72 1.066 1.494 2.082 2.48 2.915c.348.291.626.513.892.677c-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287a.3.3 0 0 1 .113.074a.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727c-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078a.253.253 0 0 1-.114-.358a1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016c.352.144.618.408 1.001.782c.392.451.462.576.685.915c.176.264.336.536.446.848c.066.194-.02.353-.25.45"/>',
  },
};

/**
 * Model id → provider slug. Derived from the id, not from a stored field: the catalog in
 * lib/chatModels.js carries the provider only inside a human-readable string, which is display copy
 * and not something to parse. Unknown ids return null so the caller can show a neutral mark rather
 * than guessing the wrong company's logo.
 */
export function providerOf(id = '') {
  const s = String(id).toLowerCase();
  if (s.includes('deepseek')) return 'deepseek';
  if (s.includes('nemotron') || s.includes('nvidia')) return 'nvidia';
  return null;
}

export function getProviderLogo(idOrSlug) {
  const key = LOGOS[idOrSlug] ? idOrSlug : providerOf(idOrSlug);
  return key && LOGOS[key] ? { slug: key, ...LOGOS[key] } : null;
}

export const PROVIDER_SLUGS = Object.keys(LOGOS);
