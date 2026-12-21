import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter,
  seedContent,
  seedContentGrant,
  seedMinimumContent,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import { schema } from '$lib/server/db';
import {
  makeLoadEvent,
  runLoad,
  expectHttpError
} from '$lib/server/__tests__/test-event';
import { load } from '../+page.server';

type Db = ReturnType<typeof setupTestDb>;
const loadEvent = makeLoadEvent;

async function fixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const owner = await seedUser(db, { username: 'owner' });
  const { campaignId, code } = await seedCampaign(db, {
    dmId,
    playerIds: [owner]
  });
  const characterId = await seedCharacter(db, {
    campaignId,
    ownerUserId: owner,
    name: 'Hero',
    document: minCharDoc('hero-1'),
    linkToCampaign: true
  });
  return { dmId, owner, code, campaignId, characterId };
}

describe('/c/[code]/character/[id] +page.server load', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  // Locks the full return shape — every key the +page.svelte template
  // reads. The character sheet is the highest-touch surface; a regression
  // here can blank the entire page.
  const REQUIRED_KEYS = [
    'campaign',
    'user',
    'role',
    'character',
    'document',
    'derived',
    'contentMap',
    'contentGroups',
    'contentCampaignId',
    'itemOptions',
    'spellOptions',
    'subclassOptions',
    'backgroundOptions',
    'featOptions',
    'liveEncounter',
    'recentActionIds'
  ] as const;

  it('returns every key the +page.svelte template reads', async () => {
    const { owner, code, characterId } = await fixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    for (const k of REQUIRED_KEYS) {
      expect(data, `expected key ${k}`).toHaveProperty(k);
    }
    expect(data.character.id).toBe(characterId);
    expect(data.character.name).toBe('Hero');
  });

  // Locks the derive() round-trip. minCharDoc is fighter L3, str 16 →
  // saves.str.proficient=true, abilities.str.mod=3, ac~16. If derive() ever
  // failed silently against the test content the derived blob would be
  // missing — fast-fail here.
  it('derives the character against the content fixture', async () => {
    const { owner, code, characterId } = await fixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    expect(data.derived).not.toBeNull();
    expect(data.derived.stats.abilities.str.score).toBe(16);
    expect(data.derived.stats.abilities.str.mod).toBe(3);
    expect(data.derived.stats.totalLevel).toBe(3);
    expect(data.derived.stats.proficiencyBonus).toBe(2);
    expect(data.derived.stats.saves.str.proficient).toBe(true);
  });

  // Locks the contentMap projection: the page ships the content closure —
  // the groups derive() and the sheet read — not the owner's whole library.
  it('ships only the content closure in contentMap', async () => {
    const { owner, code, characterId } = await fixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const keys = Object.keys(data.contentMap);
    expect(keys).toEqual(
      expect.arrayContaining(['species/human/_', 'class/fighter/_', 'background/soldier/_'])
    );
    // A monster no sheet read touches stays on the server.
    expect(keys.join(' ')).not.toMatch(/goblin/);
    expect(data.contentGroups).toEqual(expect.arrayContaining(['species/human', 'class/fighter']));
    // Every shipped row belongs to a group the page holds completely.
    for (const k of keys) expect(data.contentGroups).toContain(k.slice(0, k.lastIndexOf('/')));
    expect(data.contentCampaignId).toBeTruthy();
  });

  it('read-only viewers get only the picker options the sheet names', async () => {
    const { dmId, campaignId, code } = await fixture(db);
    const owner = await seedUser(db, { username: 'owner2' });
    const viewer = await seedUser(db, { username: 'viewer' });
    await db.insert(schema.campaignMembers).values([
      { campaignId, userId: owner, role: 'player', joinedAt: new Date() },
      { campaignId, userId: viewer, role: 'player', joinedAt: new Date() }
    ]);
    await seedContent(db, [
      { kind: 'item', slug: 'longsword', data: { category: 'weapon' } },
      { kind: 'item', slug: 'lute', data: { category: 'gear' } }
    ]);
    const doc = {
      ...minCharDoc('held'),
      inventory: [
        { contentKind: 'item', contentSlug: 'longsword', version: 1, equipped: true, attuned: false }
      ]
    };
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Holder',
      document: doc,
      linkToCampaign: true
    });
    const as = (id: string, username: string) =>
      runLoad(load, loadEvent({
        user: { id, username, isAdmin: false, email: null, emailVerified: false },
        params: { code, id: characterId }
      }));
    const slugs = (opts: Array<{ slug: string }>) => opts.map((o) => o.slug).sort();
    const ro = await as(viewer, 'viewer');
    expect(slugs(ro.itemOptions)).toEqual(['longsword']);
    const rw = await as(owner, 'owner2');
    expect(slugs(rw.itemOptions)).toEqual(['longsword', 'lute']);
    const dm = await as(dmId, 'dm');
    expect(slugs(dm.itemOptions)).toEqual(['longsword', 'lute']);
    // Same derived output and content for every viewer.
    expect(JSON.stringify(ro.derived)).toBe(JSON.stringify(rw.derived));
    expect(JSON.stringify(ro.contentMap)).toBe(JSON.stringify(rw.contentMap));
  });

  it('a player’s sheet resolves and offers the packs the DM shares with the campaign', async () => {
    const { dmId, owner, campaignId, code } = await fixture(db);
    await seedContent(db, [
      // The DM's private, unpublished import.
      {
        kind: 'feat',
        slug: 'dm-feat',
        ownerUserId: dmId,
        publishedAt: null,
        data: { description: 'private prose' }
      },
      { kind: 'feat', slug: 'dm-other', ownerUserId: dmId, publishedAt: null, data: {} }
    ]);
    const [{ packSlug }] = await db
      .select({ packSlug: schema.content.packSlug })
      .from(schema.content)
      .limit(1);
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Granted',
      document: { ...minCharDoc('granted'), feats: [{ kind: 'feat', slug: 'dm-feat', version: 1 }] },
      linkToCampaign: true
    });
    const loadAsOwner = () =>
      runLoad(load, loadEvent({
        user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
        params: { code, id: characterId }
      }));
    const dmFeatKey = ['feat', 'dm-feat', dmId].join('/');
    const featSlugs = (opts: Array<{ slug: string }>) => opts.map((o) => o.slug);

    const before = await loadAsOwner();
    expect(before.contentMap[dmFeatKey]).toBeUndefined();
    expect(featSlugs(before.featOptions)).not.toContain('dm-other');

    await seedContentGrant(db, { campaignId, grantType: 'pack', grantKey: packSlug });
    const after = await loadAsOwner();
    const row = after.contentMap[dmFeatKey];
    expect(row).toBeDefined();
    // Feat prose isn't rendered from the content map, so it doesn't ship there.
    expect(row.data.description).toBeUndefined();
    // Not on the sheet → not in the closure, but the picker offers it.
    expect(Object.keys(after.contentMap).join(' ')).not.toMatch(/dm-other/);
    expect(featSlugs(after.featOptions)).toEqual(expect.arrayContaining(['dm-feat', 'dm-other']));
  });

  // Locks the document=null branch — characters without a doc still render
  // the picker options. A regression here breaks the "+ new character" flow.
  it('returns null derived when the character has no document', async () => {
    await seedMinimumContent(db);
    const dmId = await seedUser(db, { username: 'dm' });
    const { campaignId, code } = await seedCampaign(db, { dmId });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: dmId,
      name: 'Blank',
      linkToCampaign: true
      // no document field
    });
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    expect(data.document).toBeNull();
    expect(data.derived).toBeNull();
    // Picker options still populated:
    expect(Array.isArray(data.itemOptions)).toBe(true);
    expect(Array.isArray(data.subclassOptions)).toBe(true);
  });

  it('redirects to /login when not signed in', async () => {
    await expect(
      load(loadEvent({
        user: null,
        params: { code: 'AAA000', id: crypto.randomUUID() }
      }))
    ).rejects.toMatchObject({ status: 303 });
  });

  it('throws 403 when the user is not a campaign member', async () => {
    const { code, characterId } = await fixture(db);
    const stranger = await seedUser(db, { username: 'stranger' });
    await expectHttpError(
      load(
        loadEvent({
          user: { id: stranger, username: 'stranger', isAdmin: false, email: null, emailVerified: false },
          params: { code, id: characterId }
        })
      ),
      403
    );
  });

  // Locks the backgroundOptions.abilityChoices contract — the bump picker in
  // +page.svelte iterates this array to populate the ability dropdowns. When
  // it's empty the dropdowns are blank (the Cloistered Scholar bug: imported
  // backgrounds from older packs omit the field). The server layer must
  // return [] when absent so the template can apply the ABILITY_KEYS fallback.
  it('backgroundOptions returns empty abilityChoices when the field is absent from background data', async () => {
    // The fixture's "soldier" background has no abilityChoices field — mirrors
    // the shape produced by the import script for non-SRD backgrounds.
    const { owner, code, characterId } = await fixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const soldier = data.backgroundOptions.find((b: { slug: string }) => b.slug === 'soldier');
    expect(soldier).toBeDefined();
    expect(soldier.abilityChoices).toEqual([]);
  });

  it('backgroundOptions surfaces abilityChoices when present in background data', async () => {
    await seedMinimumContent(db);
    await seedContent(db, [
      {
        kind: 'background',
        slug: 'acolyte',
        name: 'Acolyte',
        data: { abilityChoices: ['int', 'wis', 'cha'], originFeat: 'magic-initiate-cleric' }
      }
    ]);
    const dmId = await seedUser(db, { username: 'dm2' });
    const owner = await seedUser(db, { username: 'owner2' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [owner] });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Hero',
      document: minCharDoc('h'),
      linkToCampaign: true
    });
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner2', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const acolyte = data.backgroundOptions.find((b: { slug: string }) => b.slug === 'acolyte');
    expect(acolyte).toBeDefined();
    expect(acolyte.abilityChoices).toEqual(['int', 'wis', 'cha']);
    // The picker records the origin feat on the document
    // (background.choices.originFeat); derive() never infers it.
    expect(acolyte.originFeat).toBe('magic-initiate-cleric');
    const soldier = data.backgroundOptions.find((b: { slug: string }) => b.slug === 'soldier');
    expect(soldier?.originFeat).toBeUndefined();
  });

  // Regression: the Received Buffs picker listed every spell (Fire Bolt,
  // Eldritch Blast…), though only spells with modifiers or activations do
  // anything as a received buff. spellOptions now carries `buffable`.
  it('spellOptions flags only modifier/activation spells as buffable', async () => {
    await seedMinimumContent(db);
    await seedContent(db, [
      {
        kind: 'spell',
        slug: 'test-buff',
        name: 'Test Buff',
        data: {
          level: 1,
          modifiers: [{ kind: 'stat-modifier', target: 'ac', mode: 'ADD', value: 2 }]
        }
      },
      {
        kind: 'spell',
        slug: 'test-zap',
        name: 'Test Zap',
        data: {
          level: 0,
          activities: [{ id: 'zap', type: 'attack', name: 'Zap', cost: 'action' }]
        }
      }
    ]);
    const dmId = await seedUser(db, { username: 'dm3' });
    const owner = await seedUser(db, { username: 'owner3' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [owner] });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Hero',
      document: minCharDoc('h3'),
      linkToCampaign: true
    });
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner3', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const opt = (slug: string) => data.spellOptions.find((s: { slug: string }) => s.slug === slug);
    expect(opt('test-buff').buffable).toBe(true);
    expect(opt('test-zap').buffable).toBe(false);
  });

  // Locks the featOptions.asiBudget / abilityChoices contract — the ASI
  // configure panel in +page.svelte reads both fields to decide whether to
  // show the ability-bump picker and which abilities are selectable. When
  // either field is absent the panel must not appear (null / [] fallbacks).
  it('featOptions returns null asiBudget and empty abilityChoices when absent from feat data', async () => {
    await seedMinimumContent(db);
    await seedContent(db, [
      { kind: 'feat', slug: 'alert', name: 'Alert', data: { category: 'general' } }
    ]);
    const dmId = await seedUser(db, { username: 'dm-fi' });
    const owner = await seedUser(db, { username: 'owner-fi' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [owner] });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Hero',
      document: minCharDoc('fi'),
      linkToCampaign: true
    });
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner-fi', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const alert = data.featOptions.find((f: { slug: string }) => f.slug === 'alert');
    expect(alert).toBeDefined();
    expect(alert.asiBudget).toBeNull();
    expect(alert.abilityChoices).toEqual([]);
  });

  it('featOptions surfaces abilityChoices and asiBudget for ASI-style feats', async () => {
    await seedMinimumContent(db);
    await seedContent(db, [
      {
        kind: 'feat',
        slug: 'ability-score-improvement',
        name: 'Ability Score Improvement',
        data: {
          category: 'general',
          abilityChoices: ['str', 'dex', 'con', 'int', 'wis', 'cha'],
          asiBudget: 2
        }
      }
    ]);
    const dmId = await seedUser(db, { username: 'dm-asi' });
    const owner = await seedUser(db, { username: 'owner-asi' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [owner] });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: owner,
      name: 'Hero',
      document: minCharDoc('asi'),
      linkToCampaign: true
    });
    const data = await runLoad(load, loadEvent({
      user: { id: owner, username: 'owner-asi', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: characterId }
    }));
    const asi = data.featOptions.find((f: { slug: string }) => f.slug === 'ability-score-improvement');
    expect(asi).toBeDefined();
    expect(asi.asiBudget).toBe(2);
    expect(asi.abilityChoices).toEqual(['str', 'dex', 'con', 'int', 'wis', 'cha']);
  });

  // Locks: a member can view but the character must be linked to *this*
  // campaign — otherwise 404. A regression in the join would silently let
  // a member view characters from any campaign they're a member of.
  it('throws 404 when the character is not linked to this campaign', async () => {
    await seedMinimumContent(db);
    const owner = await seedUser(db, { username: 'owner' });
    const dmA = await seedUser(db, { username: 'dm-a' });
    const dmB = await seedUser(db, { username: 'dm-b' });
    const { code: codeA } = await seedCampaign(db, {
      dmId: dmA,
      playerIds: [owner]
    });
    const { campaignId: campaignBId } = await seedCampaign(db, {
      dmId: dmB,
      playerIds: [owner]
    });
    // Character is linked only to campaign B, but we hit the URL for A.
    const characterId = await seedCharacter(db, {
      campaignId: campaignBId,
      ownerUserId: owner,
      name: 'B-Only',
      document: minCharDoc('h'),
      linkToCampaign: true
    });
    await expectHttpError(
      load(
        loadEvent({
          user: { id: owner, username: 'owner', isAdmin: false, email: null, emailVerified: false },
          params: { code: codeA, id: characterId }
        })
      ),
      404
    );
  });
});
