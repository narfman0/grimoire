import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb } from './test-db';
import { seedUser, seedCampaign, seedCharacter, seedMinimumContent, minCharDoc } from './fixtures';
import { recordCharacterChanges, addNote } from '$lib/server/session-log';
import { applyVitalsOpsToCharacter } from '$lib/server/vitals/apply';
import { buildPartyDashboard } from '$lib/server/party-dashboard';
import { activityFromLog, COMBAT_LOG_KINDS } from '$lib/dashboard/activity';

type Db = ReturnType<typeof setupTestDb>;

describe('party view activity feed', () => {
  let db: Db;
  beforeEach(() => {
    db = setupTestDb();
  });

  it('keeps combat and vitals changes, drops build edits and notes', async () => {
    await seedMinimumContent(db);
    const dmId = await seedUser(db, { username: 'dm' });
    const annId = await seedUser(db, { username: 'ann' });
    const { campaignId } = await seedCampaign(db, { dmId, playerIds: [annId], code: 'ACTVTY' });
    const base = { ...minCharDoc('d'), name: 'Dratheous' };
    const id = await seedCharacter(db, { campaignId, ownerUserId: annId, linkToCampaign: true, document: base });

    // Build edits, the way the sheet PATCH logs them.
    const withBow = {
      ...base,
      inventory: [{ contentKind: 'item', contentSlug: 'longbow', version: 1, equipped: false, attuned: false }]
    };
    await recordCharacterChanges({ characterId: id, before: JSON.stringify(base), after: JSON.stringify(withBow), actorUserId: annId });
    const leveled = { ...withBow, classes: [{ ...base.classes[0], level: 4, hpRolledPerLevel: [10, 6, 5, 6] }] };
    await recordCharacterChanges({ characterId: id, before: JSON.stringify(withBow), after: JSON.stringify(leveled), actorUserId: annId });
    await addNote({ campaignId, actorUserId: dmId, text: 'They reach the bridge', isPrivate: false });
    // A short rest from the sheet.
    await recordCharacterChanges({
      characterId: id,
      before: JSON.stringify({ ...base, currentHp: 10 }),
      after: JSON.stringify({ ...base, currentHp: 15 }),
      actorUserId: annId,
      reason: 'short-rest'
    });
    // Combat, through vitals ops.
    await applyVitalsOpsToCharacter(
      id,
      [{ op: 'damage', amount: 4 }, { op: 'addCondition', condition: 'prone' }, { op: 'spendHitDie', classSlug: 'fighter' }],
      { actorUserId: dmId, campaignId }
    );

    const dash = await buildPartyDashboard({ id: campaignId, name: 'x' });
    const kinds = dash.log.filter((e) => e.source === 'session').map((e) => e.kind);
    // The raw log really does carry the noise…
    expect(kinds).toEqual(expect.arrayContaining(['inventory', 'level', 'note', 'rest', 'hp', 'condition', 'resource']));

    // …and the feed doesn't.
    const feed = activityFromLog(dash.log, 20);
    const kept = dash.log.filter((e) => feed.some((f) => f.id === e.id)).map((e) => e.kind);
    expect(new Set(kept)).toEqual(new Set(['rest', 'hp', 'condition', 'resource']));
    expect(feed.map((f) => f.text).join('\n')).not.toMatch(/longbow|→ 4|bridge/i);
    expect(feed.find((f) => /HP/.test(f.text))?.text).toContain('· dm');
  });

  it('allowlists exactly the combat kinds', () => {
    expect([...COMBAT_LOG_KINDS].sort()).toEqual(
      ['concentration', 'condition', 'death-save', 'hp', 'resource', 'rest', 'spell-slot'].sort()
    );
  });
});
