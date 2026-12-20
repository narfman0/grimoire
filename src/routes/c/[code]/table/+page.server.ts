// Table view — the live party view for a campaign member. Same dashboard
// payload (and the same player lens) as the spectator link, plus per-member
// write access: anyone in the party may adjust anyone's in-combat state when
// the campaign allows it (editOthersVitals / planForOthers, both on by
// default); the DM and each character's owner always may. The server
// enforces the same rule on every write — this only decides which cards
// show controls. See $lib/server/party-dashboard and $lib/server/vitals.

import { error, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { getMembershipByCode } from '$lib/server/auth/membership';
import { getCampaignPermissions } from '$lib/server/auth/campaign-permissions';
import { buildPartyDashboard } from '$lib/server/party-dashboard';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  if (!locals.user) throw redirect(303, '/login');
  const code = params.code.toUpperCase();
  const membership = await getMembershipByCode(locals.user.id, code);
  if (!membership) throw error(403, 'not a member of this campaign');
  const [campaign] = await db
    .select({ id: schema.campaigns.id, code: schema.campaigns.code, name: schema.campaigns.name })
    .from(schema.campaigns)
    .where(eq(schema.campaigns.id, membership.campaignId))
    .limit(1);
  if (!campaign) throw error(404, 'campaign not found');

  const perms = await getCampaignPermissions(campaign.id);
  // Owners via the join table — never the characters.campaignId soft pointer.
  const owners = await db
    .select({ id: schema.characters.id, ownerUserId: schema.characters.ownerUserId })
    .from(schema.characters)
    .innerJoin(
      schema.campaignCharacters,
      eq(schema.campaignCharacters.characterId, schema.characters.id)
    )
    .where(eq(schema.campaignCharacters.campaignId, campaign.id));
  const isDm = membership.role === 'dm';
  const access: Record<string, { vitals: boolean; economy: boolean }> = {};
  for (const o of owners) {
    const mine = isDm || o.ownerUserId === locals.user.id;
    access[o.id] = { vitals: mine || perms.editOthersVitals, economy: mine || perms.planForOthers };
  }

  return {
    campaign: { code: campaign.code, name: campaign.name },
    role: membership.role,
    access,
    dashboard: await buildPartyDashboard(campaign),
    wide: true
  };
};
