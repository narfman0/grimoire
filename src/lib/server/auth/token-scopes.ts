// What a personal API token may do (auth/api-tokens.ts). Kept free of
// database imports so the request schemas can share the list.

export const SCOPES = {
  'content:import': {
    label: 'Import content',
    description: 'Upload packs as your own homebrew. Nothing else: no characters, campaigns or account settings.',
    adminOnly: false
  },
  'feedback:agent': {
    label: 'Work the feedback queue',
    description: 'Read feedback reports and change their status and notes. For the agent worker.',
    adminOnly: true
  },
  'characters:sync': {
    label: 'Sync characters',
    description:
      'Read, write and create character documents and link them into campaigns. For the D&D Beyond sync script.',
    adminOnly: true
  }
} as const;

export type Scope = keyof typeof SCOPES;
export const SCOPE_NAMES = Object.keys(SCOPES) as [Scope, ...Scope[]];

/** What each scope reaches: `METHOD route-id` (the route id as SvelteKit
 *  names it, e.g. `/api/characters/[id]`). */
const SCOPE_ROUTES: Record<Scope, readonly string[]> = {
  'content:import': ['POST /api/homebrew/import'],
  'feedback:agent': [
    'GET /api/feedback',
    'GET /api/feedback/[number]',
    'PATCH /api/feedback/[number]',
    'GET /api/feedback/activity'
  ],
  // PATCH, not PUT: PATCH carries the baseUpdatedAt compare-and-set and
  // publishes to the party view; PUT does neither.
  'characters:sync': [
    'GET /api/characters',
    'POST /api/characters',
    'GET /api/characters/[id]',
    'PATCH /api/characters/[id]',
    'POST /api/campaigns/[code]/characters'
  ]
};

/** The `METHOD route-id` pairs a scope reaches. */
export function scopeRoutes(scope: Scope): readonly string[] {
  return SCOPE_ROUTES[scope];
}

export function scopesAllow(scopes: readonly string[], method: string, routeId: string | null): boolean {
  if (!routeId) return false;
  const wanted = `${method.toUpperCase()} ${routeId}`;
  // hasOwn: a scope name must be a key of the table, not of its prototype.
  return scopes.some((s) => Object.hasOwn(SCOPE_ROUTES, s) && SCOPE_ROUTES[s as Scope].includes(wanted));
}

export function isScope(name: unknown): name is Scope {
  return typeof name === 'string' && Object.hasOwn(SCOPES, name);
}

/** Scopes this user may put on a token, and (request-auth.ts) the scopes a
 *  token of theirs may use right now: an admin-only scope on the token of a
 *  user who is no longer an admin grants nothing. */
export function scopesFor(isAdmin: boolean): Scope[] {
  return SCOPE_NAMES.filter((s) => isAdmin || !SCOPES[s].adminOnly);
}
