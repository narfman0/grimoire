// Party vitals writes — the live party view (/c/[code]/table).
//
// Anyone in the campaign may adjust any party member's in-combat state —
// HP, temp HP, slots, class resources, hit dice, conditions, death saves,
// concentration, inspiration — when the campaign allows `editOthersVitals`,
// and the combat economy when it allows `planForOthers` (both default on).
// The DM and the character's owner always may. Spectator links are
// token-only and never reach this route: the watch view is read-only.
//
// Body: a batch of ops applied atomically against the stored values (see
// $lib/rules/vitals-ops), with a client opId for idempotent retries.

import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '$lib/server/db';
import {
  CampaignCode,
  Uuid,
  VitalsConflictResponse,
  VitalsOpsRequest,
  VitalsOpsResponse
} from '$lib/server/api/schemas';
import { parseJson, parseParams } from '$lib/server/api/validate';
import { requireMembershipByCode } from '$lib/server/auth/membership';
import { requireUser } from '$lib/server/auth/guards';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import type { VitalsOp } from '$lib/rules/vitals-ops';
import { requirePartyOpsAccess, vitalsResponse } from '$lib/server/vitals/route';
import type { RequestHandler } from './$types';

const Params = z.object({ code: CampaignCode, id: Uuid });

export const POST: RequestHandler = async ({ params, request, locals }) => {
  const user = requireUser(locals);
  const { code, id } = parseParams({ code: params.code?.toUpperCase(), id: params.id }, Params);
  const m = await requireMembershipByCode(user, code);

  // Linked via the join table — never the characters.campaignId soft pointer.
  const linked = await db
    .select({ id: schema.campaignCharacters.characterId })
    .from(schema.campaignCharacters)
    .where(
      and(
        eq(schema.campaignCharacters.campaignId, m.campaignId),
        eq(schema.campaignCharacters.characterId, id)
      )
    )
    .limit(1);
  if (linked.length === 0) throw error(404, 'character not in this campaign');

  const body = await parseJson(request, VitalsOpsRequest);
  const ops = body.ops as VitalsOp[];
  await requirePartyOpsAccess(user.id, m.role, m.campaignId, id, ops);
  return vitalsResponse(id, { opId: body.opId, ops }, { actorUserId: user.id, campaignId: m.campaignId });
};

export const _openapi: RouteOpenApi = {
  POST: {
    summary: "Apply vitals ops to a party member (HP, slots, resources, conditions, economy…)",
    description:
      'Ops are applied atomically against the stored values; deltas never conflict. setHp / setTempHp ' +
      'are compare-and-set and answer 409 with the current values when `expected` is stale. A repeated ' +
      'opId returns the original result. Members need editOthersVitals (economy ops: planForOthers) ' +
      'unless they are the DM or own the character.',
    params: Params,
    body: VitalsOpsRequest,
    response: VitalsOpsResponse,
    errors: [
      { status: 403, description: 'Not a member, or the campaign permissions forbid editing others' },
      { status: 404, description: 'Character not linked to this campaign' },
      {
        status: 409,
        description:
          'A compare-and-set op saw a different value (body: current vitals), or the character has no usable document',
        schema: VitalsConflictResponse
      }
    ]
  }
};
