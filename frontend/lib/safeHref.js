// safeHref — gate a URL before it becomes an anchor href.
// React does NOT sanitize href values, so a `javascript:`/`data:`/`vbscript:` URL reaching a raw
// <a href={...}> executes on click. Web-search results and scraped-page URLs flow through the chat
// sinks (they're urljoin'd from attacker-controlled page markup), so allow only http(s) and
// relative URLs; return undefined (no navigable href) for anything else. Legitimate links are
// unaffected — only exotic schemes become non-clickable.
export function safeHref(url) {
  if (typeof url !== 'string') return undefined;
  const s = url.trim();
  if (!s) return undefined;
  const scheme = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (scheme) {
    const p = scheme[1].toLowerCase();
    if (p !== 'http' && p !== 'https') return undefined;
  }
  return s;
}
