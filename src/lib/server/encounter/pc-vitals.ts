import type { VitalsOp, VitalsState } from '$lib/rules/vitals-ops';
import { applyVitalsOpsToCharacter } from '$lib/server/vitals/apply';

// Scoped writes to a PC's combat vitals — the request shapes the encounter
// routes, the DM's quick HP control and the session log's HP restore have
// always used, now translated into vitals ops and applied by the atomic core
// ($lib/server/vitals/apply).
//
// PC HP and conditions live inside `characters.document`, not on the
// participants row. Letting those routes call the character PATCH would hand
// whoever can apply damage the ability to rewrite the whole sheet; vitals
// ops can't touch anything outside the vitals projection, by construction.
// Authorisation is the caller's job (see campaign-permissions.ts).
//
// These used to load the document, await, and write it back whole with no
// version check — a lost-update race. The translation to ops now happens
// *inside* the core's transaction (the ops-builder callback), so even the
// absolute-value requests ("set conditions to [...]") are atomic.

/** The only fields a vitals write may change. */
export interface PcVitalsPatch {
  currentHp?: number;
  tempHp?: number;
  conditions?: string[];
  /** Cleared automatically when currentHp rises above 0. */
  deathSaves?: { successes: number; failures: number } | null;
  /** Current HP of an active polymorph / wild-shape form. Ignored when the
   *  character has no form — it never creates one. */
  formHp?: number;
}

/** Ops that turn the stored vitals into the patch's absolute values. */
export function opsForPatch(patch: PcVitalsPatch, cur: VitalsState): VitalsOp[] {
  const ops: VitalsOp[] = [];
  if (patch.tempHp !== undefined) {
    ops.push({ op: 'setTempHp', value: patch.tempHp, expected: cur.tempHp });
  }
  if (patch.formHp !== undefined && cur.form) {
    ops.push({ op: 'adjustFormHp', delta: patch.formHp - cur.form.currentHp });
  }
  if (patch.currentHp !== undefined) {
    ops.push({ op: 'setHp', value: patch.currentHp, expected: cur.currentHp });
  }
  if (patch.conditions !== undefined) {
    const want = new Set(patch.conditions);
    for (const c of cur.conditions) if (!want.has(c)) ops.push({ op: 'removeCondition', condition: c });
    for (const c of patch.conditions) if (!cur.conditions.includes(c)) ops.push({ op: 'addCondition', condition: c });
  }
  if (patch.deathSaves !== undefined) {
    if (patch.deathSaves === null) ops.push({ op: 'clearDeathSaves' });
    else {
      const s = patch.deathSaves.successes - (cur.deathSaves?.successes ?? 0);
      const f = patch.deathSaves.failures - (cur.deathSaves?.failures ?? 0);
      if (s) ops.push({ op: 'deathSave', result: 'success', delta: s });
      if (f) ops.push({ op: 'deathSave', result: 'failure', delta: f });
    }
  }
  return ops;
}

/**
 * Apply a vitals patch to a character document. Returns the resulting
 * `{ currentHp, tempHp }` so the caller can record a before/after snapshot on
 * the action log.
 */
export async function applyPcVitals(
  characterId: string,
  patch: PcVitalsPatch,
  /** Session-log attribution. `amendsLogId` marks the write as a correction
   *  of an earlier log row (an HP restore). */
  log: { actorUserId?: string | null; amendsLogId?: string; campaignId?: string | null } = {}
): Promise<{ currentHp: number; tempHp: number }> {
  const out = await applyVitalsOpsToCharacter(characterId, (cur) => opsForPatch(patch, cur), {
    actorUserId: log.actorUserId ?? null,
    amendsLogId: log.amendsLogId,
    campaignId: log.campaignId
  });
  return { currentHp: out.vitals.currentHp, tempHp: out.vitals.tempHp };
}

/** A relative HP change — exactly one of the two. */
export type HpDelta = { damage: number; heal?: undefined } | { heal: number; damage?: undefined };

/**
 * Apply quick damage or healing to a PC, computed server-side from the
 * stored document at commit time — concurrent deltas all land.
 *
 * Damage runs the same absorption the sheet uses: temp HP first, then an
 * active polymorph form's HP, overflow to the base character
 * ($lib/rules/hp). Healing is capped at the derived max HP, which is why
 * this needs the campaign: content grants decide what derive() can see.
 * Resistances and the like are not applied — this is "take 7", not "take 7
 * fire"; typed damage stays on the encounter resolve flow.
 */
export async function applyPcHpDelta(
  characterId: string,
  delta: HpDelta,
  campaignId: string,
  actorUserId: string | null = null
): Promise<{ currentHp: number; tempHp: number }> {
  const op: VitalsOp =
    delta.damage !== undefined ? { op: 'damage', amount: delta.damage } : { op: 'heal', amount: delta.heal };
  const out = await applyVitalsOpsToCharacter(characterId, [op], { actorUserId, campaignId });
  return { currentHp: out.vitals.currentHp, tempHp: out.vitals.tempHp };
}
