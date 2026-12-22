// Small-avatar URLs for character portraits.
//
// The static gallery portraits (/portraits/<name>.jpg, 512×768) have 96×144
// WebP thumbnails next to them (scripts/portrait-thumbs.mjs). Small avatars
// use the thumbnail; any other URL — an uploaded portrait served by
// /api/portraits/[id], an external link — is returned unchanged.

const GALLERY_JPG = /^\/portraits\/([a-z0-9][a-z0-9-]*)\.jpg$/;

export function portraitThumb<T extends string | null | undefined>(url: T): T | string {
  if (!url) return url;
  const m = GALLERY_JPG.exec(url);
  return m ? `/portraits/${m[1]}.thumb.webp` : url;
}
