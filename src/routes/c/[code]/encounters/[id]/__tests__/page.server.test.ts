import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from '$lib/server/__tests__/test-db';
import {
  seedUser,
  seedCampaign,
  seedEncounter,
  seedParticipant,
  seedCharacter,
  seedActionLog,
  seedContent,
  seedMinimumContent,
  seedContentGrant,
  minCharDoc
} from '$lib/server/__tests__/fixtures';
import {
  makeLoadEvent,
  runLoad,
  expectHttpError
} from '$lib/server/__tests__/test-event';
import { load } from '../+page.server';

type Db = ReturnType<typeof setupTestDb>;
const loadEvent = makeLoadEvent;

async function dmFixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const { campaignId, code } = await seedCampaign(db, { dmId });
  const encounterId = await seedEncounter(db, {
    campaignId,
    status: 'live',
    name: 'Goblin Den'
  });
  const monsterId = await seedParticipant(db, {
    encounterId,
    kind: 'monster',
    name: 'Goblin',
    statblockSlug: 'goblin'
  });
  return { dmId, campaignId, code, encounterId, monsterId };
}

async function dmPlusPlayerFixture(db: Db) {
  await seedMinimumContent(db);
  const dmId = await seedUser(db, { username: 'dm' });
  const playerId = await seedUser(db, { username: 'player' });
  const { campaignId, code } = await seedCampaign(db, {
    dmId,
    playerIds: [playerId]
  });
  const characterId = await seedCharacter(db, {
    campaignId,
    ownerUserId: playerId,
    name: 'Hero',
    document: minCharDoc('hero-1'),
    linkToCampaign: true
  });
  const encounterId = await seedEncounter(db, {
    campaignId,
    status: 'live'
  });
  const pcId = await seedParticipant(db, {
    encounterId,
    kind: 'pc',
    characterId,
    name: 'Hero'
  });
  const monsterId = await seedParticipant(db, {
    encounterId,
    kind: 'monster',
    name: 'Goblin',
    statblockSlug: 'goblin'
  });
  return { dmId, playerId, encounterId, code, pcId, monsterId };
}

describe('/c/[code]/encounters/[id] +page.server load', () => {
  let db: Db;
  beforeEach(() => { db = setupTestDb(); });

  // Locks the load fn's overall return shape. The +page.svelte template
  // reads ~15 distinct top-level data.X keys; if the load fn ever drops
  // one (the `4f347c0` / `afa334d` regression class) this fails fast.
  const REQUIRED_KEYS = [
    'campaign',
    'user',
    'role',
    'encounter',
    'participants',
    'monsterOptions',
    'participantSpells',
    'participantPcStats',
    'participantPcActions',
    'participantPcEconomy',
    'myParticipantIds',
    'participantPcConcentrating',
    'participantPcReceivedBuffs',
    'participantPlans',
    'actionLog',
    'party',
    'campaignCharacters'
  ] as const;

  it('returns every key the +page.svelte template reads', async () => {
    const { dmId, code, encounterId } = await dmFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    for (const k of REQUIRED_KEYS) {
      expect(data, `expected key ${k}`).toHaveProperty(k);
    }
    expect(data.encounter.id).toBe(encounterId);
    expect(data.role).toBe('dm');
  });

  // Locks the monster-slug → statblock projection. A regression in the
  // content query or monsterDerive would silently leave the statblock
  // empty, breaking the inline statblock view on the encounter page.
  it('projects a monster participant\'s statblock from the content row', async () => {
    const { dmId, code, encounterId, monsterId } = await dmFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const monster = data.participants.find((p: { id: string }) => p.id === monsterId);
    expect(monster).toBeDefined();
    expect(monster.statblockSlug).toBe('goblin');
    expect(monster.statblock).not.toBeNull();
    expect(monster.statblock.ac).toBe(15);
    expect(monster.statblock.actions.length).toBeGreaterThan(0);
    expect(monster.statblock.actions[0].name).toBe('Scimitar');
    // statblockActions (the slim picker shape) is populated too.
    expect(monster.statblockActions.length).toBeGreaterThan(0);
  });

  // Locks the monsterOptions picker. DM-only — non-DMs shouldn't see the
  // full monster catalog. The shape here is derived from content+monsters.
  it('returns monsterOptions[] from the content catalog', async () => {
    const { dmId, code, encounterId } = await dmFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const slugs = data.monsterOptions.map((m: { slug: string }) => m.slug);
    expect(slugs).toContain('goblin');
    const goblin = data.monsterOptions.find((m: { slug: string }) => m.slug === 'goblin');
    expect(goblin.name).toBe('Goblin');
    expect(goblin.cr).toBe('1/4');
  });

  it("scopes monsterOptions to the DM's lookup and ships summaries, not statblocks", async () => {
    const { dmId, campaignId, code, encounterId } = await dmFixture(db);
    const strangerId = await seedUser(db, { username: 'stranger' });
    const grantedId = await seedUser(db, { username: 'granted' });
    const mon = { cr: '2', hp: { max: 30 }, ac: 14, type: 'beast', size: 'large', actions: [{ name: 'Bite' }] };
    await seedContent(db, [
      { kind: 'monster', slug: 'dm-private', ownerUserId: dmId, publishedAt: null, data: mon },
      { kind: 'monster', slug: 'stranger-private', ownerUserId: strangerId, publishedAt: null, data: mon },
      { kind: 'monster', slug: 'stranger-published', ownerUserId: strangerId, data: mon },
      { kind: 'monster', slug: 'granted-beast', ownerUserId: grantedId, data: mon }
    ]);
    await seedContentGrant(db, { campaignId, grantType: 'author', grantKey: grantedId });

    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const slugs = data.monsterOptions.map((m: { slug: string }) => m.slug);
    expect(slugs).toEqual(expect.arrayContaining(['goblin', 'dm-private', 'granted-beast']));
    expect(slugs).not.toContain('stranger-private');
    expect(slugs).not.toContain('stranger-published');

    const own = data.monsterOptions.find((m: { slug: string }) => m.slug === 'dm-private');
    expect(own).toEqual({
      slug: 'dm-private',
      name: 'dm-private',
      source: expect.any(String),
      version: 1,
      authorUserId: dmId,
      cr: '2',
      maxHp: 30,
      ac: 14,
      type: 'beast',
      size: 'large'
    });
    // No full rows in page data: the preview fetches them on demand.
    expect(data.monsterOptions.some((m: Record<string, unknown>) => 'data' in m)).toBe(false);
    expect(JSON.stringify(data.monsterOptions)).not.toContain('Bite');
  });

  it('ships no monster catalog to players', async () => {
    const { playerId, code, encounterId } = await dmPlusPlayerFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: playerId, username: 'player', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    expect(data.monsterOptions).toEqual([]);
  });

  // Locks the party-budget projection. Sums level across PC participants
  // linked to this encounter — used by the encounter header summary.
  it('computes the party block from PC participants', async () => {
    const { playerId, code, encounterId } = await dmPlusPlayerFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: playerId, username: 'player', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    expect(data.party.size).toBe(1);
    expect(data.party.totalLevel).toBe(3); // minCharDoc → fighter L3
    expect(data.party.avgLevel).toBe(3);
  });

  // Locks the participantPcStats projection — every PC participant gets
  // a compact stats blob via derive(). Empty derive output (because content
  // lookup found nothing) would be the silent regression.
  it('produces participantPcStats for PC rows via derive()', async () => {
    const { playerId, code, encounterId, pcId } = await dmPlusPlayerFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: playerId, username: 'player', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const stats = data.participantPcStats[pcId];
    expect(stats).toBeDefined();
    expect(stats.abilities.str.score).toBe(16); // matches minCharDoc
    expect(stats.totalLevel).toBe(3);
    expect(stats.hp.max).toBeGreaterThan(0);
  });

  // Locks the player-side redaction path. A monster with `hidden: true`
  // disappears entirely from the player projection.
  // Locks: the DM always sees real monster names in placeholderName. A
  // prior bug stamped every non-PC row with "Enemy N" in the DM branch
  // even though the UI renders `placeholderName ?? name` — DMs ended up
  // seeing "Enemy 1, Enemy 2" instead of "Goblin", "Orc".
  it('DM placeholderName mirrors the real monster name', async () => {
    const { dmId, code, encounterId } = await dmFixture(db);
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const goblin = data.participants.find((p: { name: string }) => p.name === 'Goblin');
    expect(goblin).toBeDefined();
    expect(goblin!.placeholderName).toBe('Goblin');
  });

  // Locks the player-side redaction for hidden non-PC names: when
  // reveals.identity is false, placeholderName becomes "Enemy N".
  it('player view shows "Enemy N" for non-PCs without identity reveal', async () => {
    const { playerId, code, encounterId, monsterId } = await dmPlusPlayerFixture(db);
    const { schema } = await import('$lib/server/__tests__/test-db');
    const { eq } = await import('drizzle-orm');
    await db
      .update(schema.participants)
      .set({
        revealsJson: JSON.stringify({ identity: false, vitals: false, combat: false, hidden: false })
      })
      .where(eq(schema.participants.id, monsterId));

    const data = await runLoad(load, loadEvent({
      user: { id: playerId, username: 'player', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const monster = data.participants.find((p: { id: string }) => p.id === monsterId);
    expect(monster!.placeholderName).toMatch(/^Enemy \d+$/);
  });

  it('redacts hidden non-PC participants from the player view', async () => {
    const { playerId, code, encounterId, monsterId } = await dmPlusPlayerFixture(db);
    // Mark the goblin as hidden.
    const { schema } = await import('$lib/server/__tests__/test-db');
    const { eq } = await import('drizzle-orm');
    await db
      .update(schema.participants)
      .set({
        revealsJson: JSON.stringify({
          identity: false,
          vitals: false,
          combat: false,
          hidden: true
        })
      })
      .where(eq(schema.participants.id, monsterId));

    const data = await runLoad(load, loadEvent({
      user: { id: playerId, username: 'player', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    const ids = data.participants.map((p: { id: string }) => p.id);
    expect(ids).not.toContain(monsterId);
  });

  // ---- action log redaction ------------------------------------------
  // Regression: the loader used to SELECT the whole action_log with no role
  // filter, so a hidden participant's real name (baked into actionLabel),
  // action id, damage roll and the target's exact HP shipped to every
  // player — the participant-list redaction above did nothing for the log.

  /** DM + player campaign with a hidden lurker, a revealed-name goblin, and
   *  the player's PC. Returns every id the log assertions need. */
  async function logFixture(db: Db) {
    const base = await dmPlusPlayerFixture(db);
    const lurkerId = await seedParticipant(db, {
      encounterId: base.encounterId,
      kind: 'monster',
      name: 'Shadow Lurker',
      reveals: { identity: false, vitals: false, combat: false, hidden: true }
    });
    return { ...base, lurkerId };
  }

  const asPlayer = (playerId: string) => ({
    id: playerId,
    username: 'player',
    isAdmin: false,
    email: null,
    emailVerified: false
  });
  const asDm = (dmId: string) => ({
    id: dmId,
    username: 'dm',
    isAdmin: false,
    email: null,
    emailVerified: false
  });

  it('neutralizes a hidden actor\'s log entry for players, in full for the DM', async () => {
    const { dmId, playerId, code, encounterId, lurkerId, pcId } = await logFixture(db);
    await seedActionLog(db, {
      encounterId,
      submittedByUserId: dmId,
      submitterRole: 'dm',
      participantId: lurkerId,
      targetParticipantId: pcId,
      actionId: 'attack:shadow-claw',
      actionLabel: 'Shadow Lurker — Shadow Claw',
      round: 1,
      attackRoll: 18,
      damageRoll: 9,
      hit: 'hit',
      targetHpBefore: 24,
      targetHpAfter: 15,
      notes: 'Shadow Lurker drops from the rafters'
    });

    const player = await runLoad(load, loadEvent({
      user: asPlayer(playerId),
      params: { code, id: encounterId }
    }));
    // The row survives so log counts don't silently desync…
    expect(player.actionLog).toHaveLength(1);
    const redacted = player.actionLog[0];
    expect(redacted.redacted).toBe(true);
    // …but nothing identifying rides along. Assert on the whole serialized
    // payload, not just the fields we remembered to null out.
    expect(JSON.stringify(redacted)).not.toContain('Shadow Lurker');
    expect(JSON.stringify(redacted)).not.toContain('shadow-claw');
    expect(redacted.participantId).toBeNull();
    expect(redacted.actionLabel).toBe('Something happens…');
    expect(redacted.actionId).toBe('');
    expect(redacted.attackRoll).toBeNull();
    expect(redacted.damageRoll).toBeNull();
    expect(redacted.hit).toBeNull();
    expect(redacted.targetHpBefore).toBeNull();
    expect(redacted.targetHpAfter).toBeNull();
    expect(redacted.notes).toBeNull();
    // The (visible) PC target stays — "something attacked Hero" leaks
    // nothing about the actor and keeps the entry meaningful.
    expect(redacted.targetParticipantId).toBe(pcId);

    // DM sees the unredacted row.
    const dm = await runLoad(load, loadEvent({
      user: asDm(dmId),
      params: { code, id: encounterId }
    }));
    const full = dm.actionLog[0];
    expect(full.redacted).toBe(false);
    expect(full.participantId).toBe(lurkerId);
    expect(full.actionLabel).toBe('Shadow Lurker — Shadow Claw');
    expect(full.damageRoll).toBe(9);
    expect(full.targetHpBefore).toBe(24);
    expect(full.targetHpAfter).toBe(15);
    expect(full.notes).toBe('Shadow Lurker drops from the rafters');
  });

  it('redacts a hidden TARGET even when the actor is visible', async () => {
    const { dmId, playerId, code, encounterId, lurkerId, pcId } = await logFixture(db);
    await seedActionLog(db, {
      encounterId,
      submittedByUserId: playerId,
      submitterRole: 'player',
      participantId: pcId,
      targetParticipantId: lurkerId,
      actionId: 'attack:longsword',
      actionLabel: 'Longsword',
      round: 1,
      attackRoll: 17,
      damageRoll: 6,
      hit: 'hit',
      targetHpBefore: 20,
      targetHpAfter: 14
    });

    const player = await runLoad(load, loadEvent({
      user: asPlayer(playerId),
      params: { code, id: encounterId }
    }));
    const entry = player.actionLog[0];
    expect(entry.redacted).toBe(true);
    // The PC's own action and roll are theirs to see…
    expect(entry.participantId).toBe(pcId);
    expect(entry.actionLabel).toBe('Longsword');
    expect(entry.damageRoll).toBe(6);
    // …but the hidden target and its HP are not.
    expect(entry.targetParticipantId).toBeNull();
    expect(entry.targetHpBefore).toBeNull();
    expect(entry.targetHpAfter).toBeNull();
  });

  it('drops exact target HP when the target\'s vitals are unrevealed', async () => {
    const { playerId, dmId, code, encounterId, pcId, monsterId } = await dmPlusPlayerFixture(db);
    const { schema } = await import('$lib/server/__tests__/test-db');
    const { eq } = await import('drizzle-orm');
    // Identity revealed, vitals still secret — the player may read the
    // goblin's name but not its HP totals.
    await db
      .update(schema.participants)
      .set({
        revealsJson: JSON.stringify({ identity: true, vitals: false, combat: false, hidden: false })
      })
      .where(eq(schema.participants.id, monsterId));
    await seedActionLog(db, {
      encounterId,
      submittedByUserId: dmId,
      participantId: pcId,
      targetParticipantId: monsterId,
      actionLabel: 'Longsword',
      round: 1,
      damageRoll: 6,
      hit: 'hit',
      targetHpBefore: 10,
      targetHpAfter: 4
    });

    const player = await runLoad(load, loadEvent({
      user: asPlayer(playerId),
      params: { code, id: encounterId }
    }));
    const entry = player.actionLog[0];
    expect(entry.targetParticipantId).toBe(monsterId); // not hidden, still listed
    expect(entry.targetHpBefore).toBeNull();
    expect(entry.targetHpAfter).toBeNull();
    expect(entry.damageRoll).toBe(6);
    expect(entry.redacted).toBe(true);
  });

  it('strips a legacy composite label naming an identity-unrevealed actor', async () => {
    const { dmId, playerId, code, encounterId, monsterId } = await dmPlusPlayerFixture(db);
    // Goblin is visible as "Enemy N" (identity false, not hidden). Rows
    // written before the label fix carry "Goblin — Scimitar".
    await seedActionLog(db, {
      encounterId,
      submittedByUserId: dmId,
      participantId: monsterId,
      actionId: 'attack:scimitar',
      actionLabel: 'Goblin — Scimitar',
      round: 1
    });

    const player = await runLoad(load, loadEvent({
      user: asPlayer(playerId),
      params: { code, id: encounterId }
    }));
    const entry = player.actionLog[0];
    expect(entry.actionLabel).toBe('Scimitar');
    expect(JSON.stringify(entry)).not.toContain('Goblin');
  });

  it('omits a hidden participant\'s plan from the player payload', async () => {
    const { playerId, dmId, code, encounterId, lurkerId } = await logFixture(db);
    const { schema } = await import('$lib/server/__tests__/test-db');
    const { eq } = await import('drizzle-orm');
    await db
      .update(schema.participants)
      .set({
        planJson: JSON.stringify({
          actionId: 'attack:shadow-claw',
          actionLabel: 'Shadow Claw',
          targetParticipantIds: [],
          notes: 'ambush from the rafters',
          updatedAt: 0
        })
      })
      .where(eq(schema.participants.id, lurkerId));

    const player = await runLoad(load, loadEvent({
      user: asPlayer(playerId),
      params: { code, id: encounterId }
    }));
    expect(player.participantPlans[lurkerId]).toBeUndefined();
    expect(JSON.stringify(player.participantPlans)).not.toContain('Shadow Claw');

    const dm = await runLoad(load, loadEvent({
      user: asDm(dmId),
      params: { code, id: encounterId }
    }));
    expect(dm.participantPlans[lurkerId]).toBeDefined();
  });

  // Locks: a player can't load a staging encounter (spoiler-safe). DM can.
  it('throws 404 for a player loading a staging encounter', async () => {
    await seedMinimumContent(db);
    const dmId = await seedUser(db, { username: 'dm' });
    const playerId = await seedUser(db, { username: 'p' });
    const { campaignId, code } = await seedCampaign(db, {
      dmId,
      playerIds: [playerId]
    });
    const encounterId = await seedEncounter(db, {
      campaignId,
      status: 'staging'
    });

    await expectHttpError(
      load(loadEvent({
        user: { id: playerId, username: 'p', isAdmin: false, email: null, emailVerified: false },
        params: { code, id: encounterId }
      })),
      404
    );

    // But the DM can.
    const data = await runLoad(load, loadEvent({
      user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
      params: { code, id: encounterId }
    }));
    expect(data.encounter.id).toBe(encounterId);
  });

  // ---- WS2 phase 4: action legality on the encounter planner -------------
  //
  // The planner has to be able to say *why* a pick is unavailable. That
  // needs the resource bits, which only exist while the loader still holds
  // the full Derived, so they ride SSR page data on participantPcActions.

  /** A PC holding an equipped, attuned wand with a 3-charge pool and two
   *  activities: a 1-charge blast and a 3-charge blast. `spentCharges`
   *  drains the pool so the affordability verdicts diverge. */
  async function wandFixture(db: Db, spentCharges: number) {
    await seedMinimumContent(db);
    await seedContent(db, [
      {
        kind: 'item',
        slug: 'test-charged-wand',
        name: 'Test Charged Wand',
        data: {
          category: 'wondrous',
          rarity: 'rare',
          charges: { max: 3, recharge: { per: 'dawn' } },
          // Rage-shaped toggle: a bonus-action activation with its own
          // per-long-rest uses, declared as an activation not an activity.
          activations: [
            {
              id: 'wand-ward',
              name: 'Ward',
              condition: 'warded',
              cost: 'bonus',
              uses: { max: 2, per: 'long-rest' }
            }
          ],
          activities: [
            {
              id: 'wand-blast-small',
              type: 'save',
              name: 'Small Blast',
              cost: 'action',
              chargeCost: 1,
              save: { ability: 'dex', dc: { value: 15 } }
            },
            {
              id: 'wand-blast-big',
              type: 'save',
              name: 'Big Blast',
              cost: 'action',
              chargeCost: 3,
              save: { ability: 'dex', dc: { value: 15 } }
            },
            {
              id: 'wand-flourish',
              type: 'utility',
              name: 'Flourish',
              cost: 'bonus'
            },
            {
              // Own `uses` block ⇒ its own pool, keyed by the action id and
              // with no `spendsResource` pointer (the Second Wind shape).
              id: 'wand-daily',
              type: 'save',
              name: 'Daily Blast',
              cost: 'action',
              uses: { max: 1, per: 'dawn' },
              save: { ability: 'dex', dc: { value: 15 } }
            }
          ]
        }
      }
    ]);
    const dmId = await seedUser(db, { username: 'dm' });
    const playerId = await seedUser(db, { username: 'player' });
    const { campaignId, code } = await seedCampaign(db, { dmId, playerIds: [playerId] });
    const characterId = await seedCharacter(db, {
      campaignId,
      ownerUserId: playerId,
      name: 'Hero',
      document: {
        ...minCharDoc('hero-wand'),
        inventory: [
          {
            contentKind: 'item',
            contentSlug: 'test-charged-wand',
            version: 1,
            equipped: true,
            attuned: true
          }
        ],
        resourcesSpent: {
          'item/test-charged-wand/charges': spentCharges,
          'item/test-charged-wand/wand-daily': 1
        },
        actionUsedThisRound: true,
        bonusActionUsedThisRound: false,
        reactionUsedThisRound: true,
        movementUsedThisRound: 15
      },
      linkToCampaign: true
    });
    const encounterId = await seedEncounter(db, { campaignId, status: 'live' });
    const pcId = await seedParticipant(db, {
      encounterId,
      kind: 'pc',
      characterId,
      name: 'Hero'
    });
    return { dmId, playerId, code, encounterId, pcId };
  }

  const dmUser = (id: string) => ({
    id,
    username: 'dm',
    isAdmin: false,
    email: null,
    emailVerified: false
  });

  it('ships resource legality bits on participantPcActions', async () => {
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 0);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const actions = data.participantPcActions[pcId];
    expect(actions).toBeDefined();
    const small = actions.find((a: { id: string }) => a.id.endsWith('/wand-blast-small'));
    expect(small).toBeDefined();
    expect(small.spendsResource).toBe('item/test-charged-wand/charges');
    expect(small.resourceCost).toBe(1);
    expect(small.resourceName).toBe('Test Charged Wand Charges');
    expect(small.resourceRemaining).toBe(3);
    expect(small.resourceMax).toBe(3);
    expect(small.affordable).toBe(true);
  });

  it('offers bonus-action activations (Rage) as planner choices', async () => {
    // Regression: the planner only enumerated derived actions, so Rage —
    // an activation — never appeared in a barbarian's bonus-action picker.
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 0);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const ward = data.participantPcActions[pcId].find(
      (a: { id: string }) => a.id === 'activation:wand-ward'
    );
    expect(ward).toBeDefined();
    expect(ward.name).toBe('Ward (2/2 left)');
    expect(ward.cost).toBe('bonus');
    expect(ward.affordable).toBe(true);
  });

  it('marks an action unaffordable when its pool cannot cover the cost', async () => {
    // 2 of 3 charges spent → 1 left: the 1-charge blast still fits, the
    // 3-charge one does not.
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 2);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const actions = data.participantPcActions[pcId];
    const small = actions.find((a: { id: string }) => a.id.endsWith('/wand-blast-small'));
    const big = actions.find((a: { id: string }) => a.id.endsWith('/wand-blast-big'));
    expect(small.affordable).toBe(true);
    expect(small.resourceRemaining).toBe(1);
    expect(big.affordable).toBe(false);
    expect(big.resourceCost).toBe(3);
    expect(big.resourceRemaining).toBe(1);
  });

  it('marks every pool action unaffordable when the pool is empty', async () => {
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 3);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const actions = data.participantPcActions[pcId];
    const small = actions.find((a: { id: string }) => a.id.endsWith('/wand-blast-small'));
    expect(small.affordable).toBe(false);
    expect(small.resourceRemaining).toBe(0);
  });

  it('actions that spend nothing are always affordable and carry no pool bits', async () => {
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 3);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const plain = data.participantPcActions[pcId].filter(
      (a: { spendsResource?: string }) => !a.spendsResource
    );
    expect(plain.length).toBeGreaterThan(0);
    for (const a of plain) {
      expect(a.affordable).toBe(true);
      expect(a.resourceRemaining).toBeUndefined();
    }
  });

  // Action-economy flags come straight off the character document, so the
  // encounter planner's "used" toggles survive a reload.
  // An activity that carries its own `uses` block emits a pool keyed by the
  // action's own id and has no `spendsResource` pointer — Second Wind, Rage,
  // Channel Divinity. Missing the `spendsResource ?? id` fallback would make
  // every such ability read as always-available.
  it('resolves a self-keyed uses pool (spendsResource ?? id)', async () => {
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 0);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    const daily = data.participantPcActions[pcId].find((a: { id: string }) =>
      a.id.endsWith('/wand-daily')
    );
    expect(daily).toBeDefined();
    expect(daily.spendsResource).toBe(daily.id);
    expect(daily.resourceMax).toBe(1);
    expect(daily.resourceRemaining).toBe(0);
    expect(daily.affordable).toBe(false);
  });

  it('projects the character document action-economy flags', async () => {
    const { dmId, code, encounterId, pcId } = await wandFixture(db, 0);
    const data = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    expect(data.participantPcEconomy[pcId]).toEqual({
      actionUsed: true,
      bonusUsed: false,
      reactionUsed: true,
      movementUsed: 15
    });
  });

  it('myParticipantIds names only the viewer\'s own characters', async () => {
    const { dmId, playerId, code, encounterId, pcId } = await wandFixture(db, 0);
    const dmData = await runLoad(
      load,
      loadEvent({ user: dmUser(dmId), params: { code, id: encounterId } })
    );
    expect(dmData.myParticipantIds).toEqual([]);

    const playerData = await runLoad(
      load,
      loadEvent({
        user: {
          id: playerId,
          username: 'player',
          isAdmin: false,
          email: null,
          emailVerified: false
        },
        params: { code, id: encounterId }
      })
    );
    expect(playerData.myParticipantIds).toEqual([pcId]);
  });

  it('redirects to /login when not signed in', async () => {
    await expect(
      load(loadEvent({
        user: null,
        params: { code: 'AAA000', id: crypto.randomUUID() }
      }))
    ).rejects.toMatchObject({ status: 303 });
  });

  it('throws 404 when the encounter is in a different campaign', async () => {
    const { dmId, code } = await dmFixture(db);
    // Build a second campaign and encounter; try to load it via the first
    // campaign's code → 404.
    const otherDm = await seedUser(db, { username: 'other-dm' });
    const { campaignId: otherCampaignId } = await seedCampaign(db, {
      dmId: otherDm
    });
    const otherEncounterId = await seedEncounter(db, {
      campaignId: otherCampaignId,
      status: 'live'
    });
    await expectHttpError(
      load(
        loadEvent({
          user: { id: dmId, username: 'dm', isAdmin: false, email: null, emailVerified: false },
          params: { code, id: otherEncounterId }
        })
      ),
      404
    );
  });
});
