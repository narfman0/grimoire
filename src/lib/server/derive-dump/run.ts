// The database half of `pnpm derive:dump` (scripts/derive-dump.mjs runs it
// against a throwaway copy of the database). Each character is derived the
// way its sheet derives it: the owner's content plus the pack grants of its
// campaign (character-page.ts), the campaign being the one asked for, else
// the character's first linked campaign, else none.

import { eq, inArray, isNotNull } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { derive } from '$lib/rules';
import type { CharacterDocument } from '$lib/rules/types';
import { CharacterDocument as CharacterDocumentSchema } from '$lib/server/api/schemas';
import { buildContentLookup } from '$lib/server/content/lookup';
import { defaultCampaignFor } from '$lib/server/vitals/apply';
import { dumpShape, type DumpEntry, type DumpError } from './shape';

/** One entry of `--docs`: a document to derive in place of the stored one
 *  (same id) or as a character that does not exist yet. */
export interface ExtraDoc {
  document: unknown;
  ownerUserId?: string;
  ownerUsername?: string;
  campaignCode?: string;
  campaignId?: string;
}

interface Target {
  name: string;
  ownerUserId: string | null;
  /** undefined: the character's default campaign. null: no campaign. */
  campaignId: string | null | undefined;
  document: CharacterDocument | null;
  error?: string;
}

export async function dumpCharacters(opts: {
  ids?: string[];
  docs?: ExtraDoc[];
}): Promise<Record<string, DumpEntry | DumpError>> {
  const targets = new Map<string, Target>();

  const columns = {
    id: schema.characters.id,
    name: schema.characters.name,
    ownerUserId: schema.characters.ownerUserId,
    document: schema.characters.document
  };
  const docIds = (opts.docs ?? []).map((e) => docId(e.document)).filter((id): id is string => id !== null);
  const byIds = (ids: string[]) =>
    ids.length > 0 ? db.select(columns).from(schema.characters).where(inArray(schema.characters.id, ids)) : [];
  const rows = opts.ids
    ? await byIds(opts.ids)
    : await db.select(columns).from(schema.characters).where(isNotNull(schema.characters.document));
  const rowById = new Map([...(await byIds(docIds)), ...rows].map((r) => [r.id, r]));

  for (const id of opts.ids ?? rows.map((r) => r.id)) {
    const row = rowById.get(id);
    if (!row) {
      targets.set(id, { name: '', ownerUserId: null, campaignId: null, document: null, error: 'character not found' });
      continue;
    }
    const parsed = parseStored(row.document);
    targets.set(id, {
      name: row.name,
      ownerUserId: row.ownerUserId,
      campaignId: undefined,
      document: parsed.document,
      ...(parsed.error ? { error: parsed.error } : {})
    });
  }

  for (const [i, entry] of (opts.docs ?? []).entries()) {
    const id = docId(entry.document) ?? `docs[${i}]`;
    const row = rowById.get(id);
    const owner = await resolveOwner(entry, row?.ownerUserId ?? null);
    const campaign = await resolveCampaign(entry, row ? undefined : null);
    // What a PATCH would store: the request schema strips unknown keys.
    const parsed = CharacterDocumentSchema.safeParse(entry.document);
    const document = parsed.success ? ({ ...parsed.data, id } as CharacterDocument) : null;
    const error =
      owner.error ??
      campaign.error ??
      (parsed.success ? undefined : `invalid document: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
    targets.set(id, {
      name: document?.name ?? row?.name ?? '',
      ownerUserId: owner.id,
      campaignId: campaign.id,
      document,
      ...(error ? { error } : {})
    });
  }

  const out: Record<string, DumpEntry | DumpError> = {};
  for (const id of [...targets.keys()].sort()) {
    const t = targets.get(id)!;
    if (t.error || !t.document) {
      out[id] = { name: t.name, error: t.error ?? 'no document' };
      continue;
    }
    const campaignId = t.campaignId === undefined ? ((await defaultCampaignFor(id)) ?? undefined) : (t.campaignId ?? undefined);
    try {
      const { lookup } = await buildContentLookup(t.ownerUserId ?? undefined, campaignId);
      out[id] = dumpShape(t.document, derive(t.document, lookup), lookup);
    } catch (e) {
      out[id] = { name: t.name, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}

function docId(document: unknown): string | null {
  const id = (document as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

function parseStored(raw: string | null): { document: CharacterDocument | null; error?: string } {
  if (!raw) return { document: null, error: 'no document' };
  try {
    return { document: JSON.parse(raw) as CharacterDocument };
  } catch {
    return { document: null, error: 'stored document is not JSON' };
  }
}

async function resolveOwner(entry: ExtraDoc, fallback: string | null): Promise<{ id: string | null; error?: string }> {
  if (entry.ownerUserId) {
    const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, entry.ownerUserId));
    return u ? { id: u.id } : { id: null, error: `no user with id ${entry.ownerUserId}` };
  }
  if (entry.ownerUsername) {
    const [u] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, entry.ownerUsername));
    return u ? { id: u.id } : { id: null, error: `no user named ${entry.ownerUsername}` };
  }
  return { id: fallback };
}

async function resolveCampaign(
  entry: ExtraDoc,
  fallback: null | undefined
): Promise<{ id: string | null | undefined; error?: string }> {
  if (entry.campaignId) {
    const [c] = await db
      .select({ id: schema.campaigns.id })
      .from(schema.campaigns)
      .where(eq(schema.campaigns.id, entry.campaignId));
    return c ? { id: c.id } : { id: null, error: `no campaign with id ${entry.campaignId}` };
  }
  if (entry.campaignCode) {
    const [c] = await db
      .select({ id: schema.campaigns.id })
      .from(schema.campaigns)
      .where(eq(schema.campaigns.code, entry.campaignCode.toUpperCase()));
    return c ? { id: c.id } : { id: null, error: `no campaign with code ${entry.campaignCode}` };
  }
  return { id: fallback };
}
