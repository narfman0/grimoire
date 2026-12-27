// The store-a-spell form of a spell-storage item (Ring of Spell Storing):
// which spells fit, and why a draft doesn't.

/** One entry per slug: the SRD and a book often both list a spell. */
export function uniqueBySlug<T extends { slug: string }>(options: readonly T[]): T[] {
  const seen = new Set<string>();
  return options.filter((o) => !seen.has(o.slug) && !!seen.add(o.slug));
}

/** Spells that still fit: level 1 up to the free levels (a cantrip takes no
 *  slot, so it can't be stored). */
export function storableSpells<T extends { slug: string; level: number }>(options: readonly T[], free: number): T[] {
  return uniqueBySlug(options.filter((s) => s.level >= 1 && s.level <= free));
}

/** Why a spell of level `base` can't be stored at `level`, or null. */
export function storeProblem(base: number, level: number, free: number): string | null {
  if (!(level >= base)) return `At least level ${base}`;
  if (level > free) return `Only ${free} level${free === 1 ? '' : 's'} free`;
  return null;
}
