// The one atomic writer for in-combat vitals.
//
// Every path that changes a character's HP, temp HP, slots, resources, hit
// dice, conditions, death saves, concentration, inspiration or combat
// economy without rewriting the whole sheet lands here: the party view and
// the sheet (POST …/vitals), the DM's quick HP control (…/hp), the encounter
// participant HP/conditions routes and the session log's HP restore.
//
// Why a separate writer: the old one (pc-vitals.ts) loaded the document,
// awaited, then wrote the whole thing back with no version check, so two
// concurrent writes — or a sheet save landing in between — silently lost
// one. Here the read, the op application and the write happen inside ONE
// synchronous better-sqlite3 transaction with no `await` between them, so
// nothing can interleave. Everything async (content lookup for derive(),
// the session log, the live push) happens before or after that window.
//
// Ops are the pure ones in $lib/rules/vitals-ops; this file adds storage,
// idempotency (opId), attribution and the live push. Authorization is the
// caller's job.

import { error } from '@sveltejs/kit';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { derive } from '$lib/rules';
import type { CharacterDocument } from '$lib/rules/types';
import {
  applyVitalsOps,
  vitalsLimitsFrom,
  vitalsOf,
  withVitals,
  VitalsConflictError,
  VitalsOpError,
  type VitalsLimits,
  type VitalsOp,
  type VitalsState
} from '$lib/rules/vitals-ops';
import { buildContentLookup } from '$lib/server/content/lookup';
import { recordCharacterChanges } from '$lib/server/session-log';
import { logger } from '$lib/server/logger';
import { publish } from '$lib/server/live/bus';
import { noteAppliedOp, recentOpIds, rememberOp } from './op-cache';

export interface ApplyVitalsOptions {
  actorUserId: string | null;
  /** Content scope for derive() (campaign content grants decide max HP and
   *  which pools exist). Null = owner scope only. */
  campaignId?: string | null;
  /** Client-generated id; a repeat returns the first result instead of
   *  applying twice. */
  opId?: string;
  /** Session-log: this write corrects an earlier row (HP restore). */
  amendsLogId?: string;
}

/** Either a fixed batch, or a function building the batch from the stored
 *  vitals *inside* the transaction — how the legacy absolute-value routes
 *  (encounter "set conditions", "set HP") become atomic without changing
 *  their request shapes. */
export type OpsSource = readonly VitalsOp[] | ((current: VitalsState) => VitalsOp[]);

export interface ApplyVitalsOutcome {
  characterId: string;
  /** ms — characters.updatedAt after the write (unchanged when the batch
   *  was a no-op). */
  updatedAt: number;
  /** ms — characters.updatedAt the batch was applied on top of. A client
   *  whose whole-document token equals this may adopt `updatedAt`. */
  previousUpdatedAt: number;
  vitals: VitalsState;
  limits: VitalsLimits;
  undo: VitalsOp[];
  summary: string;
  recentOpIds: string[];
}

/** A compare-and-set op lost: the route answers 409 with the current
 *  values and who last changed HP. */
export class VitalsCasConflict extends Error {
  constructor(
    readonly field: 'currentHp' | 'tempHp',
    readonly expected: number,
    readonly actual: number,
    readonly vitals: VitalsState,
    readonly updatedAt: number,
    readonly lastChangedBy: string | null
  ) {
    super(`${field} changed to ${actual}`);
    this.name = 'VitalsCasConflict';
  }
}

function nextUpdatedAt(prev: Date): Date {
  // Monotonic, matching the characters PATCH route: updatedAt is the
  // optimistic-concurrency token, so it must move even within one ms.
  return new Date(Math.max(Date.now(), prev.getTime() + 1));
}

function parseDoc(raw: string | null): Record<string, unknown> {
  if (!raw) throw error(409, 'character has no document to update');
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object') return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  // Refuse rather than overwrite: a document we can't parse is one we can't
  // safely copy through.
  throw error(409, 'character document is not valid JSON');
}

type Lookup = Awaited<ReturnType<typeof buildContentLookup>>['lookup'];

function limitsFor(doc: Record<string, unknown>, lookup: Lookup | null): VitalsLimits {
  if (!lookup) return vitalsLimitsFrom(doc as unknown as CharacterDocument, null);
  try {
    return vitalsLimitsFrom(
      doc as unknown as CharacterDocument,
      derive(doc as unknown as CharacterDocument, lookup)
    );
  } catch {
    // derive() throws on malformed docs. Without limits, heal and spend
    // refuse (VitalsOpError) rather than guess; damage still works.
    return vitalsLimitsFrom(doc as unknown as CharacterDocument, null);
  }
}

async function usernameOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [u] = await db
    .select({ username: schema.users.username })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return u?.username ?? null;
}

async function linkedCampaignIds(characterId: string): Promise<string[]> {
  const rows = await db
    .select({ campaignId: schema.campaignCharacters.campaignId })
    .from(schema.campaignCharacters)
    .where(eq(schema.campaignCharacters.characterId, characterId));
  return rows.map((r) => r.campaignId);
}

/** Username of whoever last changed this character's HP, from the session
 *  log. Best effort — null when unknown. */
export async function lastHpChangedBy(characterId: string): Promise<string | null> {
  try {
    const [row] = await db
      .select({ username: schema.users.username })
      .from(schema.sessionLog)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessionLog.actorUserId))
      .where(and(eq(schema.sessionLog.characterId, characterId), inArray(schema.sessionLog.kind, ['hp'])))
      .orderBy(desc(schema.sessionLog.createdAt))
      .limit(1);
    return row?.username ?? null;
  } catch {
    return null;
  }
}

/** First campaign the character is linked to — the content scope for a
 *  write that didn't name one (the sheet). */
export async function defaultCampaignFor(characterId: string): Promise<string | null> {
  const [row] = await db
    .select({ campaignId: schema.campaignCharacters.campaignId })
    .from(schema.campaignCharacters)
    .where(eq(schema.campaignCharacters.characterId, characterId))
    .orderBy(schema.campaignCharacters.addedAt)
    .limit(1);
  return row?.campaignId ?? null;
}

async function applyNow(
  characterId: string,
  source: OpsSource,
  opts: ApplyVitalsOptions
): Promise<ApplyVitalsOutcome> {
  // ---- async preparation: nothing here may decide what gets written ----
  const [meta] = await db
    .select({ ownerUserId: schema.characters.ownerUserId })
    .from(schema.characters)
    .where(eq(schema.characters.id, characterId))
    .limit(1);
  if (!meta) throw error(404, 'character not found');
  let lookup: Lookup | null = null;
  try {
    lookup = (await buildContentLookup(meta.ownerUserId ?? undefined, opts.campaignId ?? undefined)).lookup;
  } catch (err) {
    logger.warn({ err, characterId }, 'vitals: content lookup failed');
  }

  // ---- the atomic window: read → apply → write, all synchronous ----
  let conflict: { err: VitalsConflictError; vitals: VitalsState; updatedAt: number } | null = null;
  const committed = db.transaction((tx) => {
    const row = tx
      .select({ document: schema.characters.document, updatedAt: schema.characters.updatedAt })
      .from(schema.characters)
      .where(eq(schema.characters.id, characterId))
      .get();
    if (!row) throw error(404, 'character not found');
    const doc = parseDoc(row.document);
    const limits = limitsFor(doc, lookup);
    const current = vitalsOf(doc);
    const ops = typeof source === 'function' ? source(current) : source;
    let result;
    try {
      result = applyVitalsOps(current, limits, ops);
    } catch (err) {
      if (err instanceof VitalsConflictError) {
        conflict = { err, vitals: current, updatedAt: row.updatedAt.getTime() };
        return null;
      }
      if (err instanceof VitalsOpError) {
        throw error(err.code === 'no-max-hp' || err.code === 'no-uses' || err.code === 'blocked' ? 409 : 400, err.message);
      }
      throw err;
    }
    const nextDoc = withVitals(doc, result.state);
    const beforeJson = row.document as string;
    const afterJson = JSON.stringify(nextDoc);
    const previousUpdatedAt = row.updatedAt.getTime();
    let updatedAt = previousUpdatedAt;
    if (afterJson !== beforeJson) {
      const now = nextUpdatedAt(row.updatedAt);
      tx.update(schema.characters)
        .set({ document: afterJson, updatedAt: now })
        .where(eq(schema.characters.id, characterId))
        .run();
      updatedAt = now.getTime();
    }
    return { result, limits, beforeJson, afterJson, previousUpdatedAt, updatedAt };
  });

  if (!committed) {
    const c = conflict as unknown as { err: VitalsConflictError; vitals: VitalsState; updatedAt: number };
    throw new VitalsCasConflict(
      c.err.field,
      c.err.expected,
      c.err.actual,
      c.vitals,
      c.updatedAt,
      await lastHpChangedBy(characterId)
    );
  }

  // ---- after commit ----
  if (opts.opId) noteAppliedOp(characterId, opts.opId);
  const changed = committed.afterJson !== committed.beforeJson;
  if (changed) {
    await recordCharacterChanges({
      characterId,
      before: committed.beforeJson,
      after: committed.afterJson,
      actorUserId: opts.actorUserId,
      amendsLogId: opts.amendsLogId
    });
  }
  const outcome: ApplyVitalsOutcome = {
    characterId,
    updatedAt: committed.updatedAt,
    previousUpdatedAt: committed.previousUpdatedAt,
    vitals: committed.result.state,
    limits: committed.limits,
    undo: committed.result.undo,
    summary: committed.result.summary,
    recentOpIds: recentOpIds(characterId)
  };
  if (changed || opts.opId) {
    try {
      const username = await usernameOf(opts.actorUserId);
      publish({
        type: 'vitals',
        campaignIds: await linkedCampaignIds(characterId),
        characterId,
        updatedAt: outcome.updatedAt,
        vitals: outcome.vitals,
        limits: outcome.limits,
        recentOpIds: outcome.recentOpIds,
        actor: username ? { username } : null,
        summary: outcome.summary,
        opId: opts.opId ?? null
      });
    } catch (err) {
      logger.error({ err, characterId }, 'vitals: live publish failed');
    }
  }
  return outcome;
}

/**
 * Apply a batch of vitals ops to a character atomically.
 *
 * Throws SvelteKit errors for 404 / 400 (bad op) / 409 (no document, no max
 * HP), and `VitalsCasConflict` when a compare-and-set op lost.
 */
export function applyVitalsOpsToCharacter(
  characterId: string,
  source: OpsSource,
  opts: ApplyVitalsOptions
): Promise<ApplyVitalsOutcome> {
  if (!opts.opId) return applyNow(characterId, source, opts);
  return rememberOp(`${opts.actorUserId ?? '-'}:${characterId}:${opts.opId}`, () =>
    applyNow(characterId, source, opts)
  );
}

/**
 * Push the current vitals of a character to live subscribers after a write
 * that didn't go through the core (the whole-document sheet PATCH), so the
 * party view sees sheet edits without waiting for its poll.
 */
export async function publishCharacterVitals(
  characterId: string,
  actorUserId: string | null,
  campaignId?: string | null
): Promise<void> {
  try {
    const [row] = await db
      .select({
        document: schema.characters.document,
        updatedAt: schema.characters.updatedAt,
        ownerUserId: schema.characters.ownerUserId
      })
      .from(schema.characters)
      .where(eq(schema.characters.id, characterId))
      .limit(1);
    if (!row?.document) return;
    const campaignIds = await linkedCampaignIds(characterId);
    if (campaignIds.length === 0) return;
    const doc = parseDoc(row.document);
    const { lookup } = await buildContentLookup(
      row.ownerUserId ?? undefined,
      campaignId ?? campaignIds[0]
    );
    const username = await usernameOf(actorUserId);
    publish({
      type: 'vitals',
      campaignIds,
      characterId,
      updatedAt: row.updatedAt.getTime(),
      vitals: vitalsOf(doc),
      limits: limitsFor(doc, lookup),
      recentOpIds: recentOpIds(characterId),
      actor: username ? { username } : null,
      summary: '',
      opId: null
    });
  } catch (err) {
    logger.warn({ err, characterId }, 'vitals: publish after sheet write failed');
  }
}
