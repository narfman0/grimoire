import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { db } from '$lib/server/db';
import { sql } from 'drizzle-orm';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
  await db.run(sql`SELECT 1`);
  // The commit CI deployed (`--env GIT_SHA`); the feedback worker compares
  // it with what it pushed to know the release is live.
  return json({ status: 'ok', version: process.env.GIT_SHA ?? null });
};

export const _openapi = {
  GET: {
    summary: 'Health check — ok if the database is reachable, with the deployed commit',
    response: z.object({ status: z.string(), version: z.string().nullable() }),
    public: true
  }
} as const;
