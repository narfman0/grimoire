// In-app feedback (docs/feedback-flow.md). A player files a report; it is
// kept here, in grimoire's own database. The agent worker on the owner's
// server reads the queue and writes back through the API with an admin's
// personal API token (scope `feedback:agent`), and the owner works it at
// /admin/feedback.
//
// The page is stored as a route id (`/c/[code]/encounters/[id]`), never a
// real path: real paths carry campaign join codes, watch tokens and share
// slugs, and the report is read by agents and sent to a model.

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '$lib/server/db';
import { logger } from '$lib/server/logger';

export type FeedbackKind = 'bug' | 'idea' | 'other';
export const FEEDBACK_STATUSES = [
  'new',
  'queued',
  'working',
  'needs-owner',
  'ready',
  'idea',
  'fixed',
  'closed'
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export type FeedbackActor = 'agent' | 'owner';

/** Commit the running build came from, when the deploy says so. */
function buildVersion(): string | null {
  return process.env.GIT_SHA || process.env.FLY_IMAGE_REF || null;
}

/** Every page route in the app, e.g. `/c/[code]/encounters/[id]`. The files
 *  are only listed, never loaded. */
const ROUTE_IDS: ReadonlySet<string> = new Set(
  Object.keys(import.meta.glob('/src/routes/**/+page.svelte')).map(
    (file) => file.slice('/src/routes'.length, -'/+page.svelte'.length) || '/'
  )
);

/** The reported page when it is one of the app's route ids, otherwise
 *  nothing. A real path never equals a route id unless the route has no
 *  parameters, so a join code or token cannot get through, whatever the
 *  client sends. */
export function safePage(page: string | undefined): string | undefined {
  return page !== undefined && ROUTE_IDS.has(page) ? page : undefined;
}

/** Blank the secret part of grimoire links a player pasted into the text:
 *  the campaign code, watch token or share slug. */
export function redactLinks(text: string): string {
  return text.replace(/(\/(?:c|watch|sheet)\/)[^\s/?#)\]>"']+/gi, '$1[redacted]');
}

export interface FeedbackInput {
  kind: FeedbackKind;
  message: string;
  page?: string;
  userAgent?: string;
  reporterId: string;
  /** An earlier report of the same reporter's that is still broken. */
  followUpOf?: number;
}

export class FeedbackFollowUpInvalid extends Error {}

/** Store a report. Numbers count up from 1 and are never reused. A
 *  follow-up must point at one of the reporter's own reports
 *  (FeedbackFollowUpInvalid otherwise). */
export function createFeedback(input: FeedbackInput): { id: string; number: number } {
  const id = crypto.randomUUID();
  const now = new Date();
  const number = db.transaction((tx) => {
    if (input.followUpOf !== undefined) {
      const earlier = tx
        .select({ reporter: schema.feedback.reporterUserId })
        .from(schema.feedback)
        .where(eq(schema.feedback.number, input.followUpOf))
        .get();
      if (!earlier || earlier.reporter !== input.reporterId) {
        throw new FeedbackFollowUpInvalid(`#${input.followUpOf} is not one of your reports`);
      }
    }
    const row = tx
      .select({ max: sql<number | null>`max(${schema.feedback.number})` })
      .from(schema.feedback)
      .get();
    const next = (row?.max ?? 0) + 1;
    tx.insert(schema.feedback)
      .values({
        id,
        number: next,
        reporterUserId: input.reporterId,
        kind: input.kind,
        message: redactLinks(input.message),
        page: safePage(input.page) ?? null,
        userAgent: input.userAgent ?? null,
        build: buildVersion(),
        status: 'new',
        followUpOf: input.followUpOf ?? null,
        createdAt: now,
        updatedAt: now
      })
      .run();
    return next;
  });
  logger.info({ feedback: number, kind: input.kind, followUpOf: input.followUpOf }, 'feedback filed');
  return { id, number };
}

type Row = typeof schema.feedback.$inferSelect;

function item(row: Row, reporter: string | null) {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind as FeedbackKind,
    status: row.status as FeedbackStatus,
    message: row.message,
    page: row.page,
    userAgent: row.userAgent,
    build: row.build,
    reporter,
    note: row.note,
    duplicateOf: row.duplicateOf,
    playerNote: row.playerNote,
    followUpOf: row.followUpOf,
    fixCommit: row.fixCommit,
    branch: row.branch,
    attempts: row.attempts,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime()
  };
}
export type FeedbackItem = ReturnType<typeof item> & { events?: FeedbackEvent[] };
export interface FeedbackEvent {
  actor: FeedbackActor;
  status: FeedbackStatus;
  note: string | null;
  createdAt: number;
}

async function usernames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => x !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({ id: schema.users.id, username: schema.users.username })
    .from(schema.users)
    .where(inArray(schema.users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.username]));
}

async function eventsFor(ids: string[]): Promise<Map<string, FeedbackEvent[]>> {
  const out = new Map<string, FeedbackEvent[]>();
  if (ids.length === 0) return out;
  const rows = await db
    .select()
    .from(schema.feedbackEvents)
    .where(inArray(schema.feedbackEvents.feedbackId, ids))
    .orderBy(asc(schema.feedbackEvents.createdAt));
  for (const r of rows) {
    const list = out.get(r.feedbackId) ?? [];
    list.push({
      actor: r.actor as FeedbackActor,
      status: r.status as FeedbackStatus,
      note: r.note,
      createdAt: r.createdAt.getTime()
    });
    out.set(r.feedbackId, list);
  }
  return out;
}

/** Reports, oldest first, optionally only in some statuses. */
export async function listFeedback(opts: {
  statuses?: FeedbackStatus[];
  withEvents?: boolean;
  limit?: number;
}): Promise<FeedbackItem[]> {
  const rows = await db
    .select()
    .from(schema.feedback)
    .where(opts.statuses?.length ? inArray(schema.feedback.status, opts.statuses) : undefined)
    .orderBy(asc(schema.feedback.number))
    .limit(opts.limit ?? 200);
  const names = await usernames(rows.map((r) => r.reporterUserId));
  const events = opts.withEvents ? await eventsFor(rows.map((r) => r.id)) : null;
  return rows.map((r) => ({
    ...item(r, r.reporterUserId ? (names.get(r.reporterUserId) ?? null) : null),
    ...(events ? { events: events.get(r.id) ?? [] } : {})
  }));
}

export async function getFeedback(number: number): Promise<FeedbackItem | null> {
  const [row] = await db.select().from(schema.feedback).where(eq(schema.feedback.number, number)).limit(1);
  if (!row) return null;
  const names = await usernames([row.reporterUserId]);
  const events = await eventsFor([row.id]);
  return {
    ...item(row, row.reporterUserId ? (names.get(row.reporterUserId) ?? null) : null),
    events: events.get(row.id) ?? []
  };
}

export interface FeedbackChange {
  status?: FeedbackStatus;
  expectStatus?: FeedbackStatus;
  note?: string;
  playerNote?: string | null;
  duplicateOf?: number | null;
  fixCommit?: string | null;
  branch?: string | null;
}

export class FeedbackConflict extends Error {}
export class FeedbackNotFound extends Error {}

/** Statuses that end a report from the reporter's point of view; reaching
 *  one notifies them. `ready` does not: the fix is not live yet. */
const RESOLVED: ReadonlySet<FeedbackStatus> = new Set<FeedbackStatus>(['fixed', 'idea', 'closed']);

/** What the reporter is told when no player note says otherwise. */
export function defaultResolvedBody(number: number, status: FeedbackStatus, duplicateOf: number | null): string {
  if (status === 'fixed') return `Your report #${number} is fixed and live.`;
  if (status === 'idea') return `Your report #${number} was saved as an idea.`;
  if (duplicateOf !== null) return `Your report #${number} is the same as #${duplicateOf}; follow that one.`;
  return `Your report #${number} was closed.`;
}

/** Change a report and record it as an event. With `expectStatus`, nothing
 *  changes unless the report is in that status now (FeedbackConflict).
 *  Moving to `working` counts an attempt. When the status changes to fixed,
 *  idea or closed, the reporter gets a `feedback_resolved` notification in
 *  the same transaction. */
export function updateFeedback(number: number, change: FeedbackChange, actor: FeedbackActor): void {
  db.transaction((tx) => {
    const row = tx.select().from(schema.feedback).where(eq(schema.feedback.number, number)).get();
    if (!row) throw new FeedbackNotFound();
    if (change.expectStatus && row.status !== change.expectStatus) {
      throw new FeedbackConflict(`#${number} is ${row.status}, not ${change.expectStatus}`);
    }
    if (change.duplicateOf !== undefined && change.duplicateOf !== null) {
      const other = tx
        .select({ id: schema.feedback.id })
        .from(schema.feedback)
        .where(eq(schema.feedback.number, change.duplicateOf))
        .get();
      if (!other || change.duplicateOf === number) {
        throw new FeedbackConflict(`#${change.duplicateOf} is not another report`);
      }
    }
    const status = change.status ?? (row.status as FeedbackStatus);
    const now = new Date();
    tx.update(schema.feedback)
      .set({
        status,
        ...(change.note !== undefined ? { note: change.note } : {}),
        ...(change.playerNote !== undefined ? { playerNote: change.playerNote } : {}),
        ...(change.duplicateOf !== undefined ? { duplicateOf: change.duplicateOf } : {}),
        ...(change.fixCommit !== undefined ? { fixCommit: change.fixCommit } : {}),
        ...(change.branch !== undefined ? { branch: change.branch } : {}),
        ...(status === 'working' && row.status !== 'working' ? { attempts: row.attempts + 1 } : {}),
        updatedAt: now
      })
      .where(and(eq(schema.feedback.id, row.id), eq(schema.feedback.status, row.status)))
      .run();
    tx.insert(schema.feedbackEvents)
      .values({
        id: crypto.randomUUID(),
        feedbackId: row.id,
        actor,
        status,
        note: change.note ?? null,
        createdAt: now
      })
      .run();
    if (status !== row.status && RESOLVED.has(status) && row.reporterUserId) {
      const playerNote = change.playerNote !== undefined ? change.playerNote : row.playerNote;
      const duplicateOf = change.duplicateOf !== undefined ? change.duplicateOf : row.duplicateOf;
      tx.insert(schema.notifications)
        .values({
          id: crypto.randomUUID(),
          userId: row.reporterUserId,
          type: 'feedback_resolved',
          feedbackNumber: row.number,
          body: playerNote?.trim() || defaultResolvedBody(row.number, status, duplicateOf),
          createdAt: now
        })
        .run();
    }
  });
  logger.info({ feedback: number, status: change.status, actor }, 'feedback updated');
}

/** A reporter's own reports, newest first: the player note, but no agent
 *  notes and no internals. */
export async function listMyFeedback(userId: string) {
  const rows = await db
    .select()
    .from(schema.feedback)
    .where(eq(schema.feedback.reporterUserId, userId))
    .orderBy(desc(schema.feedback.number))
    .limit(100);
  return rows.map((r) => ({
    number: r.number,
    kind: r.kind as FeedbackKind,
    status: r.status as FeedbackStatus,
    message: r.message,
    playerNote: r.playerNote,
    followUpOf: r.followUpOf,
    duplicateOf: r.duplicateOf,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime()
  }));
}
