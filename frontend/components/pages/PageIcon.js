'use client';

/*
  PageIcon — the ONE renderer for a page's icon, wherever it appears.

  A page icon used to be an emoji and nothing else. It can now also be a picture, so the stored value
  is either an emoji or a short REFERENCE, and every place that draws an icon has to understand the
  same three forms or a page shows a different mark in the tree than it does in its own header:

    "📄"            an emoji — still the default and by far the common case
    "img:<url>"     an uploaded logo. The URL is a page asset (`/api/pages/asset/…`), resolved
                    through `pageAssetUrl` exactly like a cover or an image block, so it works on
                    every origin the app is served from.
    "logo:<id>"     the workspace's own mark — "the company logo" — drawn by the SAME
                    <WorkspaceLogo> the master panel and the switcher use, so it is pixel-identical
                    to the logo shown everywhere else rather than a second drawing of it.

  Anything unrecognised falls back to the emoji path, which renders it as text — so an older or a
  hand-edited value can never produce an empty icon.
*/

import { pageAssetUrl } from '@/lib/pagesApi';
import { WorkspaceLogo } from '@/lib/workspaceLogos';   // named, as every other call site imports it

export const ICON_IMG = 'img:';
export const ICON_LOGO = 'logo:';

export const isImageIcon = (v) => typeof v === 'string' && v.startsWith(ICON_IMG);
export const isLogoIcon = (v) => typeof v === 'string' && v.startsWith(ICON_LOGO);
export const isPictureIcon = (v) => isImageIcon(v) || isLogoIcon(v);

/** The asset URL behind an "img:" icon (''), for callers that need the raw src. */
export const iconImageUrl = (v) => (isImageIcon(v) ? pageAssetUrl(v.slice(ICON_IMG.length)) : '');
/** The workspace-logo id behind a "logo:" icon (''). */
export const iconLogoId = (v) => (isLogoIcon(v) ? v.slice(ICON_LOGO.length) : '');

export default function PageIcon({ icon, size = 46, fallback = '📄', seed = '', style, className }) {
  const v = typeof icon === 'string' ? icon : '';

  if (isImageIcon(v)) {
    const src = iconImageUrl(v);
    if (src) {
      return (
        <img
          className={className}
          src={src}
          alt=""
          width={size}
          height={size}
          /* `cover` so a non-square upload fills the square without distorting — the same thing the
             cover image does. A logo is usually square already; this is for the ones that are not. */
          style={{ width: size, height: size, objectFit: 'cover', borderRadius: Math.round(size * 0.18), display: 'block', ...style }}
        />
      );
    }
  }

  if (isLogoIcon(v)) {
    return (
      <span className={className} style={{ display: 'inline-flex', lineHeight: 0, ...style }}>
        <WorkspaceLogo id={iconLogoId(v)} seed={seed} size={size} rounded />
      </span>
    );
  }

  // emoji (or anything unknown) — rendered as text at the caller's size
  return (
    <span className={className} style={{ fontSize: size, lineHeight: 1, ...style }} aria-hidden="true">
      {v || fallback}
    </span>
  );
}
