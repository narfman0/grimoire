// Shared handler body for the two vitals endpoints
// (POST /api/campaigns/[code]/characters/[id]/vitals — the party view —
// and POST /api/characters/[id]/vitals — the sheet). Each route does its own
// authorization, then hands over here.

import { json } from '@sveltejs/kit';
import { ECONOMY_OPS, type VitalsOp } from '$lib/rules/vitals-ops';
import type { Role } from '$lib/server/auth/membership';
import { requirePlanWriteAccess, requireVitalsWriteAccess } from '$lib/server/encounter/vitals-access';
import { applyVitalsOpsToCharacter, VitalsCasConflict } from './apply';

/**
 * Party writes go through the same gate as the encounter routes, so one
 * campaign switch governs both screens: vitals ops answer to
 * `editOthersVitals`, combat-economy ops (action / bonus / reaction /
 * movement / new round) to `planForOthers`. The DM and the character's
 * owner always may.
 */
export async function requirePartyOpsAccess(
  userId: string,
  role: Role,
  campaignId: string,
  characterId: string,
  ops: readonly VitalsOp[]
): Promise<void> {
  const target = { kind: 'pc', characterId };
  if (ops.some((o) => !ECONOMY_OPS.has(o.op))) {
    await requireVitalsWriteAccess(userId, role, campaignId, target);
  }
  if (ops.some((o) => ECONOMY_OPS.has(o.op))) {
    await requirePlanWriteAccess(userId, role, campaignId, target, 'edit combat state');
  }
}

export async function vitalsResponse(
  characterId: string,
  body: { opId: string; ops: VitalsOp[] },
  opts: { actorUserId: string; campaignId: string | null }
): Promise<Response> {
  try {
    const out = await applyVitalsOpsToCharacter(characterId, body.ops, {
      actorUserId: opts.actorUserId,
      campaignId: opts.campaignId,
      opId: body.opId
    });
    return json({
      updatedAt: out.updatedAt,
      previousUpdatedAt: out.previousUpdatedAt,
      vitals: out.vitals,
      limits: out.limits,
      undo: out.undo,
      summary: out.summary,
      recentOpIds: out.recentOpIds
    });
  } catch (err) {
    if (err instanceof VitalsCasConflict) {
      return json(
        {
          message: err.message,
          field: err.field,
          expected: err.expected,
          actual: err.actual,
          vitals: err.vitals,
          updatedAt: err.updatedAt,
          lastChangedBy: err.lastChangedBy
        },
        { status: 409 }
      );
    }
    throw err;
  }
}
