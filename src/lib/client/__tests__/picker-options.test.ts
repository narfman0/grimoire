import { describe, it, expect, vi } from 'vitest';
import {
  PickerOptionsStore,
  sheetSlugs,
  type OptionsFetcher,
  type PickerLists
} from '../picker-options';
import type { CharacterDocument } from '$lib/rules/types';

const feat = (slug: string, extra: Record<string, unknown> = {}) =>
  ({
    slug,
    name: slug,
    source: 'srd',
    pickerId: `${slug}|`,
    authorUserId: null,
    isHomebrew: false,
    isSubscribed: false,
    category: '',
    prerequisite: '',
    abilityChoices: [],
    asiBudget: null,
    repeatable: false,
    choices: null,
    ...extra
  }) as PickerLists['feat'][number];

const empty = (): PickerLists => ({ item: [], spell: [], feat: [], subclass: [], background: [] });
const noSlugs = () => sheetSlugs(null);

function store(
  fetcher: OptionsFetcher,
  opts: { base?: PickerLists; canList?: boolean } = {}
) {
  const onChange = vi.fn();
  const s = new PickerOptionsStore(
    opts.base ?? empty(),
    noSlugs(),
    fetcher,
    opts.canList ?? true,
    onChange
  );
  return { s, onChange };
}

describe('PickerOptionsStore', () => {
  it('fetches a kind’s whole list once, on first want', async () => {
    const fetcher = vi.fn(async () => [feat('alert'), feat('tough')]) as unknown as OptionsFetcher;
    const { s, onChange } = store(fetcher);
    expect(s.status('feat')).toBe('idle');
    s.want('feat');
    expect(s.status('feat')).toBe('loading');
    s.want('feat');
    await s.settled();
    expect(s.status('feat')).toBe('ready');
    expect(s.list('feat').map((o) => o.slug)).toEqual(['alert', 'tough']);
    s.want('feat');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('feat');
    expect(onChange).toHaveBeenCalled();
  });

  it('reports an error and retries on the next want', async () => {
    let fail = true;
    const fetcher = vi.fn(async () => {
      if (fail) throw new Error('down');
      return [feat('alert')];
    }) as unknown as OptionsFetcher;
    const { s } = store(fetcher);
    s.want('feat');
    await s.settled();
    expect(s.status('feat')).toBe('error');
    fail = false;
    s.want('feat');
    await s.settled();
    expect(s.status('feat')).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('read-only sheets never fetch whole lists', async () => {
    const fetcher = vi.fn() as unknown as OptionsFetcher;
    const { s } = store(fetcher, { canList: false });
    s.want('item');
    await s.settled();
    expect(s.status('item')).toBe('idle');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('lists the page’s named entries until loaded, then the whole list with their prose', async () => {
    const base = { ...empty(), feat: [feat('tough', { description: 'Tough prose' })] };
    const fetcher = (async () => [feat('alert'), feat('tough')]) as unknown as OptionsFetcher;
    const { s } = store(fetcher, { base });
    expect(s.list('feat').map((o) => o.slug)).toEqual(['tough']);
    s.want('feat');
    await s.settled();
    const list = s.list('feat');
    expect(list.map((o) => o.slug)).toEqual(['alert', 'tough']);
    expect(list[1].description).toBe('Tough prose');
    expect(list[0].description).toBeUndefined();
  });

  it('fetches entries an edit names, batched per kind, never twice', async () => {
    const fetcher = vi.fn(async (_kind: string, slugs?: string[]) =>
      (slugs ?? []).filter((s) => s !== 'gone').map((s) => feat(s, { description: `${s} prose` }))
    ) as unknown as OptionsFetcher;
    const { s } = store(fetcher);
    const doc = {
      feats: [
        { kind: 'feat', slug: 'alert', version: 1 },
        { kind: 'feat', slug: 'gone', version: 1 }
      ]
    } as unknown as CharacterDocument;
    s.describe(sheetSlugs(doc));
    s.describe(sheetSlugs(doc));
    await s.settled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('feat', ['alert', 'gone']);
    expect(s.list('feat')).toEqual([expect.objectContaining({ slug: 'alert', description: 'alert prose' })]);
    // A missing row isn't re-requested.
    s.describe(sheetSlugs(doc));
    await s.settled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not re-request what the page already answered', async () => {
    const fetcher = vi.fn(async () => []) as unknown as OptionsFetcher;
    const doc = { feats: [{ kind: 'feat', slug: 'alert', version: 1 }] } as unknown as CharacterDocument;
    const s = new PickerOptionsStore(empty(), sheetSlugs(doc), fetcher, true, () => {});
    s.describe(sheetSlugs(doc));
    await s.settled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('sheetSlugs', () => {
  it('collects every picker kind a document names', () => {
    const doc = {
      feats: [{ kind: 'feat', slug: 'alert', version: 1 }],
      background: { kind: 'background', slug: 'sage', version: 1, choices: { originFeat: 'magic-initiate' } },
      classes: [{ slug: 'wizard', level: 3, subclass: 'evoker' }],
      spells: { known: [{ kind: 'spell', slug: 'fireball', version: 1 }], prepared: ['shield'] },
      receivedBuffs: [{ id: 'b', spellSlug: 'bless' }],
      inventory: [
        {
          contentKind: 'item',
          contentSlug: 'ring',
          stored: [{ slug: 'cure-wounds', level: 1 }],
          choices: { baseWeapon: 'longsword' }
        },
        { contentKind: 'custom', contentSlug: 'rope' }
      ]
    } as unknown as CharacterDocument;
    const out = sheetSlugs(doc, { feat: ['tough', null] });
    expect([...out.feat].sort()).toEqual(['alert', 'magic-initiate', 'tough']);
    expect([...out.background]).toEqual(['sage']);
    expect([...out.subclass]).toEqual(['evoker']);
    expect([...out.spell].sort()).toEqual(['bless', 'cure-wounds', 'fireball', 'longsword', 'shield']);
    expect([...out.item].sort()).toEqual(['longsword', 'ring']);
  });
});
