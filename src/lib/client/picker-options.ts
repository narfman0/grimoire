// Client half of the sheet's picker option lists.
//
// Page data carries only the picker entries the sheet names (with their
// description prose, for hovers). A picker asks for its kind's whole list
// the first time it opens — one GET /api/characters/[id]/options per kind,
// held for as long as the sheet's store lives (the sheet builds a new store
// when the character, campaign or server content generation changes). When
// an edit brings a slug onto the sheet that no entry covers (a feat just
// added, an item a poll brought in), the store fetches that entry, prose
// included, so its hover works without a reload.

import { api } from '$lib/client/api';
import type { CharacterDocument } from '$lib/rules/types';
import type {
  PickerKind,
  PickerOptionsByKind
} from '$lib/server/content/picker-options';

export type { PickerKind } from '$lib/server/content/picker-options';
export const PICKER_KINDS: readonly PickerKind[] = ['item', 'spell', 'feat', 'subclass', 'background'];

/** idle: not asked for; loading; ready: whole list held; error: retry. */
export type PickerStatus = 'idle' | 'loading' | 'ready' | 'error';

export type PickerLists = {
  [K in PickerKind]: Array<PickerOptionsByKind[K]>;
};

export type OptionsFetcher = <K extends PickerKind>(
  kind: K,
  slugs?: string[]
) => Promise<Array<PickerOptionsByKind[K]>>;

/** Default fetcher: the character's options endpoint, scoped like the page. */
export function characterOptionsFetcher(
  characterId: string,
  campaignId: string | null
): OptionsFetcher {
  return async (kind, slugs) => {
    const q = new URLSearchParams({ kind });
    if (slugs) q.set('slugs', slugs.join(','));
    if (campaignId) q.set('campaignId', campaignId);
    // Silent: the picker shows its own retry; a background top-up failing
    // just leaves a hover without prose.
    const res = await api.get<{ options: Array<PickerOptionsByKind[typeof kind]> }>(
      `/api/characters/${characterId}/options?${q}`,
      { silent: true }
    );
    return res.options;
  };
}

/** The slugs of each picker kind a document names — the entries its sheet
 *  shows hover text or labels for. */
export function sheetSlugs(
  doc: CharacterDocument | null,
  extra: Partial<Record<PickerKind, Array<string | null | undefined>>> = {}
): Record<PickerKind, Set<string>> {
  const out: Record<PickerKind, Set<string>> = {
    item: new Set(),
    spell: new Set(),
    feat: new Set(),
    subclass: new Set(),
    background: new Set()
  };
  const add = (kind: PickerKind, slug: unknown) => {
    if (typeof slug === 'string' && slug) out[kind].add(slug);
  };
  if (doc) {
    for (const f of doc.feats ?? []) add('feat', f.slug);
    const originFeat = (doc.background?.choices as { originFeat?: unknown } | undefined)?.originFeat;
    add('feat', originFeat);
    add('background', doc.background?.slug);
    for (const c of doc.classes ?? []) add('subclass', c.subclass);
    for (const s of doc.spells?.known ?? []) add('spell', s.slug);
    for (const s of doc.spells?.prepared ?? []) add('spell', s);
    for (const b of doc.receivedBuffs ?? []) add('spell', b.spellSlug);
    for (const slot of doc.inventory ?? []) {
      if (slot.contentKind === 'item') add('item', slot.contentSlug);
      for (const st of slot.stored ?? []) add('spell', st.slug);
      // Item choice picks: a spell (spell choice) or an item (base weapon).
      for (const v of Object.values(slot.choices ?? {})) {
        add('spell', v);
        add('item', v);
      }
    }
  }
  for (const kind of PICKER_KINDS) for (const s of extra[kind] ?? []) add(kind, s);
  return out;
}

const BATCH = 200;

export class PickerOptionsStore {
  /** Entries with prose, by pickerId: page data plus on-demand top-ups. */
  private described: { [K in PickerKind]: Map<string, PickerOptionsByKind[K]> } = {
    item: new Map(),
    spell: new Map(),
    feat: new Map(),
    subclass: new Map(),
    background: new Map()
  };
  /** Whole lists, once fetched. */
  private full: Partial<PickerLists> = {};
  private statuses: Record<PickerKind, PickerStatus> = {
    item: 'idle',
    spell: 'idle',
    feat: 'idle',
    subclass: 'idle',
    background: 'idle'
  };
  /** Slugs already answered (by page data or a top-up), per kind. */
  private answered: Record<PickerKind, Set<string>> = sheetSlugs(null);
  private queued: Record<PickerKind, string[]> = {
    item: [],
    spell: [],
    feat: [],
    subclass: [],
    background: []
  };
  private scheduled = false;
  private pending = new Set<Promise<unknown>>();

  constructor(
    base: PickerLists,
    /** Slugs the server answered for in `base` (the page's document). */
    baseSlugs: Record<PickerKind, Set<string>>,
    private readonly fetcher: OptionsFetcher,
    /** Whole lists are for editors; read-only sheets never fetch them. */
    private readonly canList: boolean,
    private readonly onChange: () => void
  ) {
    this.reset(base, baseSlugs);
  }

  /** Take a fresh page payload. Fetched lists and top-ups are kept. */
  reset(base: PickerLists, baseSlugs: Record<PickerKind, Set<string>>): void {
    for (const kind of PICKER_KINDS) {
      const map = this.described[kind] as Map<string, PickerOptionsByKind[typeof kind]>;
      for (const o of base[kind]) map.set(o.pickerId, o as PickerOptionsByKind[typeof kind]);
      for (const s of baseSlugs[kind]) this.answered[kind].add(s);
    }
  }

  status(kind: PickerKind): PickerStatus {
    return this.statuses[kind];
  }

  /** The kind's options: the whole list once fetched (entries with prose
   *  swapped in), else the entries the sheet names. */
  list<K extends PickerKind>(kind: K): Array<PickerOptionsByKind[K]> {
    const described = this.described[kind] as Map<string, PickerOptionsByKind[K]>;
    const full = this.full[kind] as Array<PickerOptionsByKind[K]> | undefined;
    if (!full) return [...described.values()];
    return full.map((o) => described.get(o.pickerId) ?? o);
  }

  /** A picker opened: fetch its whole list once. Retries after an error. */
  want(kind: PickerKind): void {
    if (!this.canList) return;
    const s = this.statuses[kind];
    if (s === 'loading' || s === 'ready') return;
    this.statuses[kind] = 'loading';
    // Notify after the caller's pass — want() is called from reactive
    // statements, which shouldn't re-enter themselves.
    queueMicrotask(() => this.onChange());
    this.track(
      this.fetcher(kind).then(
        (options) => {
          (this.full as Record<PickerKind, unknown>)[kind] = options;
          this.statuses[kind] = 'ready';
          this.onChange();
        },
        () => {
          this.statuses[kind] = 'error';
          this.onChange();
        }
      )
    );
  }

  /** Make sure every slug in `slugs` has been asked for with its prose;
   *  batches the misses of one pass into one request per kind. */
  describe(slugs: Record<PickerKind, Set<string>>): void {
    let any = false;
    for (const kind of PICKER_KINDS) {
      for (const s of slugs[kind]) {
        if (this.answered[kind].has(s)) continue;
        this.answered[kind].add(s);
        this.queued[kind].push(s);
        any = true;
      }
    }
    if (!any || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.flush();
    });
  }

  /** Resolves once every request in flight has settled (tests). */
  async settled(): Promise<void> {
    while (this.scheduled || this.pending.size > 0) {
      if (this.pending.size > 0) await Promise.allSettled([...this.pending]);
      else await Promise.resolve();
    }
  }

  private flush(): void {
    for (const kind of PICKER_KINDS) {
      while (this.queued[kind].length > 0) {
        const batch = this.queued[kind].splice(0, BATCH);
        this.track(
          this.fetcher(kind, batch).then(
            (options) => {
              const map = this.described[kind] as Map<string, PickerOptionsByKind[typeof kind]>;
              for (const o of options) map.set(o.pickerId, o);
              this.onChange();
            },
            // Left unanswered for this page's life — no retry storm; the
            // entry's hover just shows no prose.
            () => undefined
          )
        );
      }
    }
  }

  private track(p: Promise<unknown>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }
}
