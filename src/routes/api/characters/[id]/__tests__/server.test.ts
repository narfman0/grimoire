import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedCharacter
} from '$lib/server/__tests__/fixtures';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { createApiToken } from '$lib/server/auth/api-tokens';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { authenticate } from '$lib/server/auth/request-auth';
import { GET, PATCH, DELETE } from '../+server';

type Db = ReturnType<typeof setupTestDb>;

/** Minimum valid CharacterDocument shape — exercises every required field
 *  in the Zod schema. Append-only: new optional fields added to the
 *  schema get their own asserts in the dedicated tests below. */
function minDoc(id: string) {
  return {
    id,
    name: 'Hero',
    classes: [{ slug: 'fighter', level: 1, hpRolledPerLevel: [10] }],
    species: { kind: 'species', slug: 'human', version: 1, choices: {} },
    feats: [],
    abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    proficienciesChosen: {},
    inventory: [],
    spells: { known: [], prepared: [] },
    currentHp: 8,
    tempHp: 0,
    hitDiceSpent: {},
    conditions: [],
    modifierToggles: {}
  };
}

async function fixture(db: Db) {
  const owner = await seedUser(db, { username: 'owner' });
  const dmId = await seedUser(db, { username: 'dm' });
  const { campaignId } = await seedCampaign(db, { dmId, playerIds: [owner] });
  const characterId = await seedCharacter(db, {
    campaignId,
    ownerUserId: owner,
    name: 'Hero',
    document: minDoc('seed'), // id gets rewritten by PATCH path; seed is fine.
    linkToCampaign: true // access checks join through campaign_characters
  });
  return { dmId, owner, campaignId, characterId };
}

const ownerOf = (id: string) => ({ id, username: 'owner', isAdmin: false, email: null, emailVerified: false });
const userOf = (id: string, username: string, isAdmin = false) =>
  ({ id, username, isAdmin, email: null, emailVerified: false });

describe('GET /api/characters/[id]', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  it('returns the character to a campaign member', async () => {
    const { owner, characterId } = await fixture(db);
    const res = await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(characterId);
    expect(body.name).toBe('Hero');
  });

  it('returns 401 without a session', async () => {
    const { characterId } = await fixture(db);
    await expectHttpError(
      GET(makeEvent({ user: null, params: { id: characterId } })),
      401
    );
  });

  it('returns 403 to a user outside the campaign', async () => {
    const { characterId } = await fixture(db);
    const stranger = await seedUser(db, { username: 'stranger' });
    await expectHttpError(
      GET(
        makeEvent({
          user: { id: stranger, username: 'stranger', isAdmin: false, email: null, emailVerified: false },
          params: { id: characterId }
        })
      ),
      403
    );
  });

  it('returns the character to the DM of the linked campaign', async () => {
    const { dmId, characterId } = await fixture(db);
    const res = await GET(makeEvent({ user: userOf(dmId, 'dm'), params: { id: characterId } }));
    expect(res.status).toBe(200);
  });

  it('returns 403 to a pending (unapproved) campaign member', async () => {
    const { campaignId, characterId } = await fixture(db);
    const pending = await seedUser(db, { username: 'pending' });
    await db.insert(schema.campaignMembers).values({
      campaignId,
      userId: pending,
      role: 'player',
      status: 'pending',
      joinedAt: new Date()
    });
    await expectHttpError(
      GET(makeEvent({ user: userOf(pending, 'pending'), params: { id: characterId } })),
      403
    );
  });

  it('returns 404 for an unknown character', async () => {
    const { owner } = await fixture(db);
    await expectHttpError(
      GET(
        makeEvent({
          user: ownerOf(owner),
          params: { id: crypto.randomUUID() }
        })
      ),
      404
    );
  });
});

describe('PATCH /api/characters/[id]', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  // Locks the name-only patch path (no document field).
  it('PATCH name updates the row and returns the new name', async () => {
    const { owner, characterId } = await fixture(db);
    const res = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { name: 'Renamed' }
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe('Renamed');
  });

  // **The Zod-strip detection test.** Every documented optional field on
  // CharacterDocument should round-trip. If someone removes a field from
  // the schema, the round-trip drops it and this fails — exactly the
  // class of regression `c93b943` was.
  it('round-trips every CharacterDocument optional field', async () => {
    const { owner, characterId } = await fixture(db);
    const docIn = {
      ...minDoc(characterId),
      // Optional fields the client sets and expects back:
      alignment: 'Lawful Good',
      // Regression: authorUserId (homebrew author stamp on refs + slots)
      // was missing from ContentRefSchema / InventorySlotSchema, so every
      // PATCH silently stripped it and same-slug homebrew resolution
      // degraded to the fallback path.
      feats: [{ kind: 'feat', slug: 'my-homebrew-feat', version: 1, authorUserId: 'author-1' }],
      subspecies: { kind: 'subspecies', slug: 'hill-dwarf', version: 1, choices: {} },
      background: { kind: 'background', slug: 'sage', version: 1, choices: {} },
      currentHp: 7,
      tempHp: 3,
      hitDiceSpent: { fighter: 1 },
      conditions: ['frightened'],
      modifierToggles: { rage: true },
      // Per-inventory-slot choice picks (parametric scroll / bound base
      // weapon) — added with the item choice-slot model; the Zod schema
      // must carry them or every PATCH silently wipes the picks.
      inventory: [
        {
          contentKind: 'item',
          contentSlug: 'test-parametric-scroll',
          version: 1,
          authorUserId: 'author-1',
          equipped: true,
          attuned: false,
          choices: { spell: 'fireball', baseWeapon: 'longsword' }
        },
        {
          contentKind: 'item',
          contentSlug: 'test-ring-of-spell-storing',
          version: 1,
          equipped: true,
          attuned: true,
          stored: [
            { slug: 'fireball', level: 4, dc: 17, label: 'from Vortha' },
            { slug: 'guiding-bolt', level: 1, attackBonus: 9 }
          ]
        }
      ],
      resourcesSpent: { 'rage:uses': 1 },
      actionUsedThisRound: true,
      bonusActionUsedThisRound: false,
      reactionUsedThisRound: true,
      movementUsedThisRound: 15,
      concentrating: { label: 'Bless', sinceRound: 2 },
      favoriteActionIds: ['longsword'],
      // Regression: these three were missing from the Zod schema and silently
      // stripped on every PATCH/PUT round-trip.
      deathSaves: { successes: 1, failures: 2 },
      polymorphForm: {
        slug: 'brown-bear',
        sourceContent: { kind: 'feature', slug: 'wild-shape' },
        currentHp: 12,
        maxHp: 34,
        roundsRemaining: 5,
        formSaveSource: 'base'
      },
      companions: [
        {
          slug: 'owl',
          name: 'Archimedes',
          sourceContent: { kind: 'spell', slug: 'find-familiar' },
          currentHp: 1,
          maxHp: 1,
          status: 'summoned',
          sharesInitiative: false
        },
        {
          slug: 'warhorse',
          name: 'Bayard',
          sourceContent: { kind: 'item', slug: 'saddle-of-the-cavalier' },
          currentHp: 19,
          maxHp: 19,
          status: 'summoned',
          isMount: true
        }
      ]
    };
    const res = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: docIn }
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.document.alignment).toBe('Lawful Good');
    expect(body.document.subspecies.slug).toBe('hill-dwarf');
    expect(body.document.tempHp).toBe(3);
    expect(body.document.conditions).toEqual(['frightened']);
    expect(body.document.resourcesSpent).toEqual({ 'rage:uses': 1 });
    expect(body.document.actionUsedThisRound).toBe(true);
    expect(body.document.movementUsedThisRound).toBe(15);
    expect(body.document.concentrating).toEqual({ label: 'Bless', sinceRound: 2 });
    expect(body.document.favoriteActionIds).toEqual(['longsword']);
    expect(body.document.deathSaves).toEqual({ successes: 1, failures: 2 });
    expect(body.document.polymorphForm).toEqual(docIn.polymorphForm);
    expect(body.document.companions).toEqual(docIn.companions);
    expect(body.document.inventory).toEqual(docIn.inventory);
    expect(body.document.feats).toEqual(docIn.feats);

    // And the same survives a re-fetch (no DB-side stripping).
    const reread = await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }));
    const reBody = await reread.json();
    expect(reBody.document.favoriteActionIds).toEqual(['longsword']);
    expect(reBody.document.deathSaves).toEqual({ successes: 1, failures: 2 });
    expect(reBody.document.polymorphForm).toEqual(docIn.polymorphForm);
    expect(reBody.document.companions).toEqual(docIn.companions);
    expect(reBody.document.inventory).toEqual(docIn.inventory);
  });

  it('round-trips the sheet-parity fields (advancement, inspiration, currency, details, slot extras)', async () => {
    const { owner, characterId } = await fixture(db);
    const docIn = {
      ...minDoc(characterId),
      advancement: { mode: 'xp' as const, xp: 6500 },
      heroicInspiration: true,
      currency: { cp: 0, sp: 7, ep: 0, gp: 198, pp: 14 },
      details: {
        gender: 'M',
        age: '120',
        size: 'Medium',
        height: "5'2\"",
        weight: '400 lb',
        faith: 'none',
        skin: 'green',
        eyes: 'black',
        hair: 'none',
        appearance: 'shell',
        backstory: 'line one\nline two',
        personalityTraits: 'curious',
        ideals: 'knowledge',
        bonds: 'a lost friend',
        flaws: 'obsessive',
        alliesAndOrganizations: '=== Organizations ===\nThe library',
        additionalNotes: 'notes'
      },
      inventory: [
        {
          contentKind: 'item',
          contentSlug: 'rations',
          version: 1,
          equipped: false,
          attuned: false,
          quantity: 10,
          name: 'Rations (1 day)',
          weight: 0
        },
        // Free-text slot: no content row, no version.
        { contentKind: 'custom', contentSlug: 'scrolls', name: 'scrolls', equipped: false, attuned: false }
      ]
    };
    const res = await PATCH(
      makeEvent({ user: ownerOf(owner), params: { id: characterId }, body: { document: docIn } })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    for (const key of ['advancement', 'heroicInspiration', 'currency', 'details', 'inventory'] as const) {
      expect(body.document[key]).toEqual(docIn[key]);
    }
    const reread = await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }));
    const reBody = await reread.json();
    expect(reBody.document.details).toEqual(docIn.details);
    expect(reBody.document.inventory).toEqual(docIn.inventory);
  });

  it('rewrites document.id to match the row id (no spoofing)', async () => {
    const { owner, characterId } = await fixture(db);
    const docIn = { ...minDoc('imposter-id') };
    const res = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: docIn }
      })
    );
    const body = await res.json();
    expect(body.document.id).toBe(characterId);
  });

  it('rejects a stranger (403)', async () => {
    const { characterId } = await fixture(db);
    const stranger = await seedUser(db, { username: 'stranger' });
    await expectHttpError(
      PATCH(
        makeEvent({
          user: { id: stranger, username: 'stranger', isAdmin: false, email: null, emailVerified: false },
          params: { id: characterId },
          body: { name: 'Pwned' }
        })
      ),
      403
    );
  });

  // The DM encounter screen applies damage to PCs by patching their document
  // — the DM of a linked campaign must keep write access.
  it('allows the DM of the linked campaign to patch a player sheet', async () => {
    const { dmId, characterId } = await fixture(db);
    const res = await PATCH(
      makeEvent({
        user: userOf(dmId, 'dm'),
        params: { id: characterId },
        body: { name: 'DM Adjusted' }
      })
    );
    expect(res.status).toBe(200);
  });

  // Regression: any co-member used to be able to overwrite any character in
  // the campaign. Player co-members are read-only.
  it('rejects a player co-member writing another player sheet (403)', async () => {
    const { campaignId, characterId } = await fixture(db);
    const rival = await seedUser(db, { username: 'rival' });
    await db.insert(schema.campaignMembers).values({
      campaignId,
      userId: rival,
      role: 'player',
      status: 'approved',
      joinedAt: new Date()
    });
    await expectHttpError(
      PATCH(
        makeEvent({
          user: userOf(rival, 'rival'),
          params: { id: characterId },
          body: { name: 'Pwned' }
        })
      ),
      403
    );
  });

  it('allows an admin to write any character', async () => {
    const { characterId } = await fixture(db);
    const admin = await seedUser(db, { username: 'admin' });
    const res = await PATCH(
      makeEvent({
        user: userOf(admin, 'admin', true),
        params: { id: characterId },
        body: { name: 'Admin Edit' }
      })
    );
    expect(res.status).toBe(200);
  });

  // ---- optimistic concurrency (baseUpdatedAt) ----

  it('PATCH without baseUpdatedAt stays last-write-wins (backward compat)', async () => {
    const { owner, characterId } = await fixture(db);
    const first = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: { ...minDoc(characterId), currentHp: 3 } }
      })
    );
    expect(first.status).toBe(200);
    // Second write carries no token — must succeed and overwrite.
    const second = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: { ...minDoc(characterId), currentHp: 1 } }
      })
    );
    expect(second.status).toBe(200);
    const body = await second.json();
    expect(body.document.currentHp).toBe(1);
  });

  it('PATCH with matching baseUpdatedAt succeeds and returns a newer updatedAt', async () => {
    const { owner, characterId } = await fixture(db);
    const before = await (
      await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }))
    ).json();
    const res = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { name: 'Fresh', baseUpdatedAt: before.updatedAt }
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe('Fresh');
    expect(body.updatedAt).toBeGreaterThan(before.updatedAt);
  });

  it('PATCH with stale baseUpdatedAt returns 409 carrying the current character', async () => {
    const { owner, characterId } = await fixture(db);
    const before = await (
      await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }))
    ).json();

    // Another writer (e.g. the DM tab) lands first.
    const first = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: { ...minDoc(characterId), currentHp: 3 } }
      })
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();

    // Our write still carries the pre-first-write token → conflict.
    const res = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: {
          document: { ...minDoc(characterId), currentHp: 1 },
          baseUpdatedAt: before.updatedAt
        }
      })
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    // The 409 body is the CURRENT serialized character, for client rebasing.
    expect(body.id).toBe(characterId);
    expect(body.updatedAt).toBe(firstBody.updatedAt);
    expect(body.document.currentHp).toBe(3);

    // And the conflicted write was NOT applied.
    const reread = await (
      await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }))
    ).json();
    expect(reread.document.currentHp).toBe(3);
    expect(reread.updatedAt).toBe(firstBody.updatedAt);
  });

  // updatedAt doubles as the concurrency token, so it must strictly increase
  // even when two writes land within the same millisecond.
  it('updatedAt strictly increases across rapid consecutive writes', async () => {
    const { owner, characterId } = await fixture(db);
    const r1 = await PATCH(
      makeEvent({ user: ownerOf(owner), params: { id: characterId }, body: { name: 'One' } })
    );
    const b1 = await r1.json();
    const r2 = await PATCH(
      makeEvent({ user: ownerOf(owner), params: { id: characterId }, body: { name: 'Two' } })
    );
    const b2 = await r2.json();
    expect(b2.updatedAt).toBeGreaterThan(b1.updatedAt);
  });

  it('rebase flow: retrying with the 409 body token succeeds', async () => {
    const { owner, characterId } = await fixture(db);
    const before = await (
      await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }))
    ).json();
    await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: { document: { ...minDoc(characterId), currentHp: 3 } }
      })
    );
    const conflicted = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: {
          document: { ...minDoc(characterId), currentHp: 1 },
          baseUpdatedAt: before.updatedAt
        }
      })
    );
    expect(conflicted.status).toBe(409);
    const current = await conflicted.json();
    // Rebase: re-apply the edit on top of the current doc + fresh token.
    const retry = await PATCH(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        body: {
          document: { ...current.document, currentHp: 1 },
          baseUpdatedAt: current.updatedAt
        }
      })
    );
    expect(retry.status).toBe(200);
    const retried = await retry.json();
    expect(retried.document.currentHp).toBe(1);
    expect(retried.updatedAt).toBeGreaterThan(current.updatedAt);
  });

  // Locks Zod refinement: an empty patch body is rejected.
  it('rejects an empty body (400)', async () => {
    const { owner, characterId } = await fixture(db);
    await expectHttpError(
      PATCH(
        makeEvent({
          user: ownerOf(owner),
          params: { id: characterId },
          body: {}
        })
      ),
      400
    );
  });

  // baseUpdatedAt is a token, not an update — alone it's still an empty patch.
  it('rejects a body carrying only baseUpdatedAt (400)', async () => {
    const { owner, characterId } = await fixture(db);
    await expectHttpError(
      PATCH(
        makeEvent({
          user: ownerOf(owner),
          params: { id: characterId },
          body: { baseUpdatedAt: Date.now() }
        })
      ),
      400
    );
  });
});

// The D&D Beyond sync script writes through a characters:sync token. The
// token goes through hooks' authenticate() first, then the same handler and
// the same write-access check a session would.
describe('PATCH /api/characters/[id] with a characters:sync token', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
    resetRateLimitState();
  });

  async function viaToken(token: string, characterId: string, body: unknown) {
    const event = makeEvent({
      method: 'PATCH',
      routeId: '/api/characters/[id]',
      params: { id: characterId },
      headers: { authorization: `Bearer ${token}` },
      body
    });
    const refused = await authenticate(event);
    if (refused) return refused;
    try {
      return await PATCH(event);
    } catch (e) {
      return { status: (e as { status?: number }).status ?? 500, json: async () => e };
    }
  }

  // Written straight to the table: the mint route would refuse a non-admin.
  const syncToken = (userId: string) =>
    createApiToken({ userId, name: 'ddb', scopes: ['characters:sync'], expiresAt: null });

  it('a non-admin holding one cannot write a stranger’s character', async () => {
    const { characterId } = await fixture(db);
    const stranger = await seedUser(db, { username: 'stranger' });
    const { token } = await syncToken(stranger);
    expect((await viaToken(token, characterId, { name: 'Pwned' })).status).toBe(403);
    const [row] = await db.select().from(schema.characters).where(eq(schema.characters.id, characterId));
    expect(row.name).toBe('Hero');
  });

  it('an admin’s behaves like the admin session, compare-and-set included', async () => {
    const { owner, characterId } = await fixture(db);
    const admin = await seedUser(db, { username: 'admin', isAdmin: true });
    const { token } = await syncToken(admin);
    const before = await (await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }))).json();

    const ok = await viaToken(token, characterId, {
      document: { ...minDoc(characterId), currentHp: 5 },
      baseUpdatedAt: before.updatedAt
    });
    expect(ok.status).toBe(200);
    const written = await ok.json();
    expect(written.document.currentHp).toBe(5);

    // Same stale token again: 409 with the current character, nothing written.
    const stale = await viaToken(token, characterId, {
      document: { ...minDoc(characterId), currentHp: 1 },
      baseUpdatedAt: before.updatedAt
    });
    expect(stale.status).toBe(409);
    const current = await stale.json();
    expect(current.updatedAt).toBe(written.updatedAt);
    expect(current.document.currentHp).toBe(5);
  });

  it('is refused on PUT, which has no compare-and-set', async () => {
    const { characterId } = await fixture(db);
    const admin = await seedUser(db, { username: 'admin', isAdmin: true });
    const { token } = await syncToken(admin);
    const event = makeEvent({
      method: 'PUT',
      routeId: '/api/characters/[id]',
      params: { id: characterId },
      headers: { authorization: `Bearer ${token}` },
      body: { name: 'Hero', document: minDoc(characterId) }
    });
    expect((await authenticate(event))?.status).toBe(403);
  });
});

describe('DELETE /api/characters/[id]', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  it('deletes the row and returns 204', async () => {
    const { owner, characterId } = await fixture(db);
    const res = await DELETE(
      makeEvent({
        user: ownerOf(owner),
        params: { id: characterId },
        method: 'DELETE'
      })
    );
    expect(res.status).toBe(204);
    const rows = await db
      .select()
      .from(schema.characters)
      .where(eq(schema.characters.id, characterId));
    expect(rows.length).toBe(0);
  });

  // Regression: any co-member used to be able to delete another player's
  // character outright. Even the DM cannot delete — only owner/admin;
  // the DM unlinks it from the campaign instead.
  it('rejects a co-member DM deleting another player character (403)', async () => {
    const { dmId, characterId } = await fixture(db);
    await expectHttpError(
      DELETE(
        makeEvent({ user: userOf(dmId, 'dm'), params: { id: characterId }, method: 'DELETE' })
      ),
      403
    );
    const rows = await db
      .select()
      .from(schema.characters)
      .where(eq(schema.characters.id, characterId));
    expect(rows.length).toBe(1);
  });
});

// ---- Standalone characters (no campaign) ----

async function standaloneFixture(db: Db) {
  const owner = await seedUser(db, { username: 'owner' });
  const characterId = await seedCharacter(db, {
    campaignId: null,
    ownerUserId: owner,
    name: 'Standalone Hero',
    document: minDoc('seed')
  });
  return { owner, characterId };
}

describe('standalone character (no campaign)', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  it('GET returns the character to its owner', async () => {
    const { owner, characterId } = await standaloneFixture(db);
    const res = await GET(makeEvent({ user: ownerOf(owner), params: { id: characterId } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(characterId);
    expect(body.campaignId).toBeNull();
  });

  it('GET returns 403 to a non-owner', async () => {
    const { characterId } = await standaloneFixture(db);
    const stranger = await seedUser(db, { username: 'stranger' });
    await expectHttpError(
      GET(makeEvent({ user: { id: stranger, username: 'stranger', isAdmin: false, email: null, emailVerified: false }, params: { id: characterId } })),
      403
    );
  });

  it('PATCH updates for the owner', async () => {
    const { owner, characterId } = await standaloneFixture(db);
    const res = await PATCH(makeEvent({ user: ownerOf(owner), params: { id: characterId }, body: { name: 'Renamed' } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe('Renamed');
  });

  it('DELETE removes the row for the owner', async () => {
    const { owner, characterId } = await standaloneFixture(db);
    const res = await DELETE(makeEvent({ user: ownerOf(owner), params: { id: characterId }, method: 'DELETE' }));
    expect(res.status).toBe(204);
    const rows = await db.select().from(schema.characters).where(eq(schema.characters.id, characterId));
    expect(rows.length).toBe(0);
  });
});
