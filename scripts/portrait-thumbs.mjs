// Generate small WebP thumbnails for the static portrait gallery.
//
//   node scripts/portrait-thumbs.mjs            # missing thumbnails only
//   node scripts/portrait-thumbs.mjs --force    # regenerate all
//
// Every static/portraits/<name>.jpg (512×768) gets a 96×144 sibling
// static/portraits/<name>.thumb.webp, which the small avatars (character
// cards and rows, party cards, campaign lists) show at 40 px — see
// $lib/portraits. The sheet header keeps the full-size image.
//
// No image library is a dependency, so this borrows Playwright's Chromium
// (already a devDependency for e2e): draw into a canvas at the target size
// with high-quality smoothing and encode WebP. Run it after adding a gallery
// portrait and commit the result; a vitest check fails while any is missing.

import { chromium } from '@playwright/test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIR = resolve(import.meta.dirname, '../static/portraits');
const WIDTH = 96;
const HEIGHT = 144;
const QUALITY = 0.82;
const force = process.argv.includes('--force');

const jpgs = readdirSync(DIR).filter((f) => f.endsWith('.jpg'));
const todo = jpgs.filter((f) => force || !existsSync(join(DIR, thumbName(f))));
if (todo.length === 0) {
  console.log(`portrait-thumbs: all ${jpgs.length} thumbnails present`);
  process.exit(0);
}

function thumbName(jpg) {
  return jpg.replace(/\.jpg$/, '.thumb.webp');
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const f of todo) {
    const src = `data:image/jpeg;base64,${readFileSync(join(DIR, f)).toString('base64')}`;
    const dataUrl = await page.evaluate(
      async ({ src, w, h, q }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        // Cover-crop to the 2:3 target from the top (avatars are object-top).
        const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const sw = w / scale;
        const sh = h / scale;
        const sx = (img.naturalWidth - sw) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, 0, sw, sh, 0, 0, w, h);
        return canvas.toDataURL('image/webp', q);
      },
      { src, w: WIDTH, h: HEIGHT, q: QUALITY }
    );
    if (!dataUrl.startsWith('data:image/webp')) throw new Error(`${f}: WebP encoding unsupported`);
    const out = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    writeFileSync(join(DIR, thumbName(f)), out);
    console.log(`portrait-thumbs: ${thumbName(f)} (${out.length} B)`);
  }
} finally {
  await browser.close();
}
