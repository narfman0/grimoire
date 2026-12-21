// Authorization shared by the character sheet's on-demand content routes
// (GET /api/characters/[id]/content and …/options): resolve the character,
// require that the caller may view it, and check the campaign whose grants
// the sheet resolves against.
//
// `campaignId` must be a campaign the character is linked to that the
// caller belongs to — or any linked campaign for the owner, an admin, or a
// DM who can write the character (the global sheet route resolves grants
// against the character's default campaign, which a DM of another of its
// campaigns may not belong to).

import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { canWriteCharacter, requireCharacterViewAccess } from '$lib/server/auth/membership';

export interface CharacterContentScope {
  ownerUserId: string | null;
  /** The caller may edit the sheet (owner, admin, DM of a linked campaign). */
  canWrite: boolean;
}

export async function authorizeCharacterContentScope(
  user: { id: string; isAdmin: boolean },
  characterId: string,
  campaignId: string | undefined
): Promise<CharacterContentScope> {
  const [row] = await db
    .select({ id: schema.characters.id, ownerUserId: schema.characters.ownerUserId })
    .from(schema.characters)
    .where(eq(schema.characters.id, characterId))
    .limit(1);
  if (!row) throw error(404, 'character not found');
  const access = await requireCharacterViewAccess(user, row);

  let writer: boolean | null = access.canEdit ? true : null;
  const canWrite = async () => (writer ??= await canWriteCharacter(user, row));

  if (campaignId) {
    const [link] = await db
      .select({ campaignId: schema.campaignCharacters.campaignId })
      .from(schema.campaignCharacters)
      .where(
        and(
          eq(schema.campaignCharacters.characterId, characterId),
          eq(schema.campaignCharacters.campaignId, campaignId)
        )
      )
      .limit(1);
    if (!link) throw error(404, 'character is not in that campaign');
    const allowed = access.sharedCampaignIds.includes(campaignId) || (await canWrite());
    if (!allowed) throw error(403, 'not a member of that campaign');
  }

  return { ownerUserId: row.ownerUserId, canWrite: await canWrite() };
}
