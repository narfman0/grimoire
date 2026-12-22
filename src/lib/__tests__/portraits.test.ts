import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { portraitThumb } from '../portraits';

describe('portraitThumb', () => {
  it('maps a gallery portrait to its WebP thumbnail', () => {
    expect(portraitThumb('/portraits/dratheous.jpg')).toBe('/portraits/dratheous.thumb.webp');
  });

  it('leaves uploaded, external and empty portraits alone', () => {
    expect(portraitThumb('/api/portraits/abc-123')).toBe('/api/portraits/abc-123');
    expect(portraitThumb('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
    expect(portraitThumb('/portraits/../secret.jpg')).toBe('/portraits/../secret.jpg');
    expect(portraitThumb(undefined)).toBeUndefined();
    expect(portraitThumb(null)).toBeNull();
    expect(portraitThumb('')).toBe('');
  });

  it('every gallery portrait has a committed thumbnail (run scripts/portrait-thumbs.mjs)', () => {
    const dir = resolve('static/portraits');
    const missing = readdirSync(dir)
      .filter((f) => f.endsWith('.jpg'))
      .filter((f) => !existsSync(join(dir, f.replace(/\.jpg$/, '.thumb.webp'))));
    expect(missing).toEqual([]);
  });
});
