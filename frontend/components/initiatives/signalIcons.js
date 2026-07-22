/* ONE signal-source → icon map for the whole Initiatives section.
   Every one of these used to be an EMOJI ('💬' '🎙️' '📄' '📃' '📊'). Emoji render
   inconsistently across platforms — frequently as a blank/tofu box, which is why signal
   cards looked like they had "no icons" — and they clash with the monochrome atmos line
   icons every other surface uses. Names are validated against components/atmos-ui/Icon.js
   (an unknown name silently falls back to a dots glyph, so do not invent one). */
export const SIG_ICON = {
  chat: 'inbox',
  message: 'inbox',
  transcript: 'mic',
  meeting: 'mic',
  file: 'file',
  page: 'file',
  statement: 'chart',
};
export const sigIcon = (s) => SIG_ICON[s] || 'inbox';
