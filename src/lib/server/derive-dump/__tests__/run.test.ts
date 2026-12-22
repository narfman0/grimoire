import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '$lib/server/__tests__/test-db';
import { seedUser, seedCampaign, seedCharacter } from '$lib/server/__tests__/fixtures';
import { seedSrdIfMissing } from '$lib/server/content/loader';
import { dumpCharacters } from '../run';

type Db = ReturnType<typeof setupTestDb>;

/** SRD-only Fighter 1. */
function fighter(id: string, con = 10) {
  return {
    id,
    name: 'Hero',
    classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
    species: { kind: 'species', slug: 'human', version: 1, choices: {} },
    feats: [],
    abilityScores: { str: 10, dex: 10, con, int: 10, wis: 10, cha: 10 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 10,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}

describe('dumpCharacters', () => {
  let db: Db;
  let owner: string;
  let code: string;
  let stored: string;
  let bare: string;

  beforeEach(async () => {
    db = setupTestDb();
    await seedSrdIfMissing();
    owner = await seedUser(db, { username: 'owner' });
    const dm = await seedUser(db, { username: 'dm' });
    ({ code } = await seedCampaign(db, { dmId: dm, playerIds: [owner], code: 'DUMPCD' }));
    stored = await seedCharacter(db, { ownerUserId: owner, name: 'Hero', document: fighter('x') });
    bare = await seedCharacter(db, { ownerUserId: owner, name: 'No Sheet' });
  });

  it('dumps every character with a document by default', async () => {
    const out = await dumpCharacters({});
    expect(Object.keys(out)).toEqual([stored]);
    expect(out[stored]).toMatchObject({ name: 'Hero', level: 1, maxHp: 10, ac: 10, proficiencyBonus: 2 });
    expect(out[stored]).not.toHaveProperty('error');
  });

  it('reports ids it cannot derive instead of dropping them', async () => {
    const missing = crypto.randomUUID();
    const out = await dumpCharacters({ ids: [stored, bare, missing] });
    expect(Object.keys(out)).toEqual([stored, bare, missing].sort());
    expect(out[bare]).toEqual({ name: 'No Sheet', error: 'no document' });
    expect(out[missing]).toEqual({ name: '', error: 'character not found' });
  });

  it('derives a --docs document in place of the stored one, and a not-yet-created one', async () => {
    const fresh = crypto.randomUUID();
    const out = await dumpCharacters({
      ids: [],
      docs: [
        { document: { ...fighter(stored, 14), notAField: true } },
        { document: { ...fighter(fresh), name: 'Newcomer' }, ownerUsername: 'owner', campaignCode: code }
      ]
    });
    expect(Object.keys(out)).toEqual([stored, fresh].sort());
    expect(out[stored]).toMatchObject({ maxHp: 12, abilities: { con: { score: 14, mod: 2 } } });
    expect(out[fresh]).toMatchObject({ name: 'Newcomer', level: 1 });
  });

  it('says why a --docs entry could not be derived', async () => {
    const out = await dumpCharacters({
      ids: [],
      docs: [
        { document: fighter('a'), ownerUsername: 'nobody' },
        { document: fighter('b'), campaignCode: 'NOPE99' },
        { document: { id: 'c', name: 'Broken' } }
      ]
    });
    expect(out.a).toMatchObject({ error: 'no user named nobody' });
    expect(out.b).toMatchObject({ error: 'no campaign with code NOPE99' });
    expect((out.c as { error: string }).error).toMatch(/^invalid document: /);
  });
});
