// GET /api/characters/[id]/options — the sheet's picker option lists,
// fetched when a picker opens. Same visibility as the sheet (global rows,
// the owner's homebrew + subscriptions, the campaign's pack grants); whole
// lists for editors only, `slugs=` entries for any viewer.

import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedContent,
  seedContentGrant,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { GET } from '../+server';

type Db = ReturnType<typeof setupTestDb>;

const user = (id: string, isAdmin = false) => ({
  id,
  username: `u-${id.slice(0, 4)}`,
  isAdmin,
  email: null,
  emailVerified: false
});

async function fixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const owner = await seedUser(db, { username: 'owner' });
  const mate = await seedUser(db, { username: 'mate' });
  const stranger = await seedUser(db, { username: 'stranger' });
  const author = await seedUser(db, { username: 'author' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [owner, mate] });
  const characterId = await seedCharacter(db, {
    campaignId,
    ownerUserId: owner,
    document: { ...minCharDoc('c'), feats: [{ kind: 'feat', slug: 'alert', version: 1 }] },
    linkToCampaign: true
  });
  await seedContent(db, [
    { kind: 'feat', slug: 'alert', name: 'Alert', data: { category: 'origin', description: 'Alert prose' } },
    { kind: 'feat', slug: 'tough', name: 'Tough', data: { category: 'general', description: 'Tough prose' } },
    // The DM's private import — reaches the sheet only through a pack grant.
    { kind: 'feat', slug: 'dm-feat', name: 'DM Feat', ownerUserId: dmId, publishedAt: null, data: { description: 'x' } },
    // The owner's homebrew, a subscribed author's, and a stranger's.
    { kind: 'feat', slug: 'mine', name: 'Mine', ownerUserId: owner, data: {} },
    { kind: 'feat', slug: 'subbed', name: 'Subbed', ownerUserId: author, data: {} },
    { kind: 'feat', slug: 'private', name: 'Private', ownerUserId: stranger, data: {} }
  ]);
  await db.insert(schema.homebrewSubscriptions).values({
    userId: owner,
    contentKind: 'feat',
    contentSlug: 'subbed',
    authorUserId: author,
    createdAt: new Date()
  });
  const [{ packSlug }] = await db
    .select({ packSlug: schema.content.packSlug })
    .from(schema.content)
    .limit(1);
  return { dmId, owner, mate, stranger, author, campaignId, characterId, packSlug };
}

async function get(
  u: ReturnType<typeof user>,
  characterId: string,
  searchParams: Record<string, string>
): Promise<Response> {
  return GET(makeEvent({ user: u, params: { id: characterId }, searchParams }) as never);
}

type Opt = { slug: string; pickerId: string; description?: string } & Record<string, unknown>;
async function options(res: Response | Promise<Response>): Promise<Opt[]> {
  const body = await (await res).json();
  return body.options;
}
const slugsOf = (opts: Opt[]) => opts.map((o) => o.slug);

describe('GET /api/characters/[id]/options', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('lists the owner’s scope by name, without prose', async () => {
    const { owner, author, characterId, campaignId } = await fixture(db);
    const opts = await options(get(user(owner), characterId, { kind: 'feat', campaignId }));
    expect(slugsOf(opts)).toEqual(['alert', 'mine', 'subbed', 'tough']);
    for (const o of opts) expect(o).not.toHaveProperty('description');
    const subbed = opts.find((o) => o.slug === 'subbed')!;
    expect(subbed).toMatchObject({
      pickerId: `subbed|${author}`,
      authorUserId: author,
      isHomebrew: true,
      isSubscribed: true
    });
    expect(opts.find((o) => o.slug === 'mine')).toMatchObject({
      isHomebrew: true,
      isSubscribed: false
    });
    expect(opts.find((o) => o.slug === 'alert')).toMatchObject({
      pickerId: 'alert|',
      authorUserId: null,
      isHomebrew: false
    });
  });

  it('offers the packs the DM shares with the campaign, in campaign scope only', async () => {
    const { owner, dmId, characterId, campaignId, packSlug } = await fixture(db);
    const ask = (params: Record<string, string>) =>
      options(get(user(owner), characterId, { kind: 'feat', ...params }));
    expect(slugsOf(await ask({ campaignId }))).not.toContain('dm-feat');
    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: packSlug });
    const granted = await ask({ campaignId });
    expect(granted.find((o) => o.slug === 'dm-feat')).toMatchObject({ authorUserId: dmId });
    // Without the campaign: owner scope, no grant.
    expect(slugsOf(await ask({}))).not.toContain('dm-feat');
  });

  it('never lists another user’s private rows', async () => {
    const { owner, dmId, characterId, campaignId } = await fixture(db);
    for (const u of [owner, dmId]) {
      const opts = await options(get(user(u), characterId, { kind: 'feat', campaignId }));
      expect(slugsOf(opts)).not.toContain('private');
    }
  });

  it('gives the whole list to editors: owner, the campaign’s DM, an admin', async () => {
    const { owner, dmId, stranger, characterId, campaignId } = await fixture(db);
    for (const u of [user(owner), user(dmId), user(stranger, true)]) {
      const opts = await options(get(u, characterId, { kind: 'feat', campaignId }));
      expect(slugsOf(opts)).toContain('tough');
    }
  });

  it('refuses the whole list to a read-only co-player, but answers slugs with prose', async () => {
    const { mate, characterId, campaignId } = await fixture(db);
    await expectHttpError(get(user(mate), characterId, { kind: 'feat', campaignId }), 403);
    const opts = await options(
      get(user(mate), characterId, { kind: 'feat', slugs: 'alert,nope', campaignId })
    );
    expect(opts).toEqual([
      expect.objectContaining({ slug: 'alert', description: 'Alert prose', category: 'origin' })
    ]);
  });

  it('refuses strangers, foreign campaigns and bad queries', async () => {
    const { dmId, owner, stranger, characterId, campaignId } = await fixture(db);
    await expectHttpError(get(user(stranger), characterId, { kind: 'feat' }), 403);
    await expectHttpError(
      get(user(stranger), characterId, { kind: 'feat', slugs: 'alert' }),
      403
    );
    const other = await seedCampaign(db, { dmId, playerIds: [owner] });
    await expectHttpError(
      get(user(owner), characterId, { kind: 'feat', campaignId: other.campaignId }),
      404
    );
    await expectHttpError(get(user(owner), characterId, { kind: 'monster', campaignId }), 400);
    await expectHttpError(get(user(owner), crypto.randomUUID(), { kind: 'feat' }), 404);
  });

  // Option shapes the pickers read (moved from the page-load tests, which
  // no longer carry whole lists).
  describe('option shapes', () => {
    async function list(kind: string, rows: Parameters<typeof seedContent>[1]) {
      const { owner, characterId, campaignId } = await fixture(db);
      await seedContent(db, rows);
      return options(get(user(owner), characterId, { kind, campaignId }));
    }

    // The bump picker iterates abilityChoices; imported backgrounds from
    // older packs omit it (the Cloistered Scholar bug) — [] then, so the
    // template applies the ABILITY_KEYS fallback.
    it('backgrounds: abilityChoices (or []) and the 2024 origin feat', async () => {
      const opts = await list('background', [
        {
          kind: 'background',
          slug: 'acolyte',
          name: 'Acolyte',
          data: { abilityChoices: ['int', 'wis', 'cha'], originFeat: 'magic-initiate-cleric' }
        }
      ]);
      const acolyte = opts.find((o) => o.slug === 'acolyte')!;
      expect(acolyte.abilityChoices).toEqual(['int', 'wis', 'cha']);
      expect(acolyte.originFeat).toBe('magic-initiate-cleric');
      const soldier = opts.find((o) => o.slug === 'soldier')!;
      expect(soldier.abilityChoices).toEqual([]);
      expect(soldier.originFeat).toBeUndefined();
    });

    // Regression: the Received Buffs picker listed every spell, though only
    // spells with modifiers or activations do anything as a received buff.
    it('spells: buffable only with modifiers/activations; lowercase class lists; level order', async () => {
      const opts = await list('spell', [
        {
          kind: 'spell',
          slug: 'test-buff',
          name: 'Test Buff',
          data: { level: 1, classes: ['Sorcerer', 'wizard'], modifiers: [{ kind: 'stat-modifier', target: 'ac', mode: 'ADD', value: 2 }] }
        },
        {
          kind: 'spell',
          slug: 'test-zap',
          name: 'Test Zap',
          data: { level: 0, activities: [{ id: 'zap', type: 'attack', name: 'Zap', cost: 'action' }] }
        }
      ]);
      expect(slugsOf(opts)).toEqual(['test-zap', 'test-buff']);
      expect(opts[1].buffable).toBe(true);
      expect(opts[1].classes).toEqual(['sorcerer', 'wizard']);
      expect(opts[0].buffable).toBe(false);
      expect(opts[0].classes).toEqual([]);
    });

    // The ASI configure panel reads asiBudget/abilityChoices to decide
    // whether to show the ability-bump picker.
    it('feats: asiBudget and abilityChoices, null / [] when absent', async () => {
      const opts = await list('feat', [
        {
          kind: 'feat',
          slug: 'ability-score-improvement',
          name: 'Ability Score Improvement',
          data: { category: 'general', abilityChoices: ['str', 'dex'], asiBudget: 2 }
        }
      ]);
      const asi = opts.find((o) => o.slug === 'ability-score-improvement')!;
      expect(asi.asiBudget).toBe(2);
      expect(asi.abilityChoices).toEqual(['str', 'dex']);
      const tough = opts.find((o) => o.slug === 'tough')!;
      expect(tough.asiBudget).toBeNull();
      expect(tough.abilityChoices).toEqual([]);
    });

    // The sheet's feat picker greys out a feat already taken unless the
    // row says it can be taken again (Ability Score Improvement).
    it('feats: repeatable from the row, false when absent', async () => {
      const opts = await list('feat', [
        {
          kind: 'feat',
          slug: 'test-repeatable',
          name: 'Test Repeatable',
          data: { category: 'general', repeatable: true }
        }
      ]);
      expect(opts.find((o) => o.slug === 'test-repeatable')!.repeatable).toBe(true);
      expect(opts.find((o) => o.slug === 'tough')!.repeatable).toBe(false);
    });

    it('items: a homebrew dice-string damage normalises to the array shape', async () => {
      const opts = await list('item', [
        { kind: 'item', slug: 'club', name: 'Club', data: { category: 'weapon', weaponType: 'simple', damage: '1d4', damageType: 'bludgeoning', mastery: 'slow' } }
      ]);
      expect(opts.find((o) => o.slug === 'club')).toMatchObject({
        category: 'weapon',
        kindHint: 'simple',
        damage: [{ dice: '1d4', type: 'bludgeoning' }],
        mastery: 'slow'
      });
    });
  });
});
