// Vitals writes from the character sheet.
//
// The sheet used to PATCH the whole document for every HP tap, which made
// "Edit conflicted with another update" routine once the party view let
// others change the same character mid-fight. Vitals edits now travel as
// ops (see $lib/rules/vitals-ops) and apply against the stored values; the
// whole-document PATCH remains for build edits and rests.
//
// Same audience as the PATCH: the owner, an admin, or the DM of a linked
// campaign. Content scope for derive() is the character's first linked
// campaign (its content grants decide max HP and which pools exist).

import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '$lib/server/db';
import {
  Uuid,
  VitalsConflictResponse,
  VitalsOpsRequest,
  VitalsOpsResponse
} from '$lib/server/api/schemas';
import { parseJson, parseParams } from '$lib/server/api/validate';
import { requireCharacterWriteAccess } from '$lib/server/auth/membership';
import { requireUser } from '$lib/server/auth/guards';
import type { RouteOpenApi } from '$lib/server/api/openapi';
import type { VitalsOp } from '$lib/rules/vitals-ops';
import { defaultCampaignFor } from '$lib/server/vitals/apply';
import { vitalsResponse } from '$lib/server/vitals/route';
import type { RequestHandler } from './$types';

const Params = z.object({ id: Uuid });

export const POST: RequestHandler = async ({ params, request, locals }) => {
  const user = requireUser(locals);
  const { id } = parseParams(params, Params);
  const [row] = await db
    .select({ id: schema.characters.id, ownerUserId: schema.characters.ownerUserId })
    .from(schema.characters)
    .where(eq(schema.characters.id, id))
    .limit(1);
  if (!row) throw error(404, 'character not found');
  await requireCharacterWriteAccess(user, row);
  const body = await parseJson(request, VitalsOpsRequest);
  return vitalsResponse(
    id,
    { opId: body.opId, ops: body.ops as VitalsOp[] },
    { actorUserId: user.id, campaignId: await defaultCampaignFor(id) }
  );
};

export const _openapi: RouteOpenApi = {
  POST: {
    summary: 'Apply vitals ops to a character from its sheet',
    description:
      'Same ops and semantics as the party route (POST /api/campaigns/{code}/characters/{id}/vitals); ' +
      'owner, admin or DM of a linked campaign only.',
    params: Params,
    body: VitalsOpsRequest,
    response: VitalsOpsResponse,
    errors: [
      403,
      404,
      {
        status: 409,
        description: 'A compare-and-set op saw a different value (body: current vitals)',
        schema: VitalsConflictResponse
      }
    ]
  }
};
