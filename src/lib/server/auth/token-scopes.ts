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
  ]
};

export function scopesAllow(scopes: readonly string[], method: string, routeId: string | null): boolean {
  if (!routeId) return false;
  const wanted = `${method.toUpperCase()} ${routeId}`;
  // hasOwn: a scope name must be a key of the table, not of its prototype.
  return scopes.some((s) => Object.hasOwn(SCOPE_ROUTES, s) && SCOPE_ROUTES[s as Scope].includes(wanted));
}

export function isScope(name: unknown): name is Scope {
  return typeof name === 'string' && Object.hasOwn(SCOPES, name);
}

/** Scopes this user may put on a token. Admin-only scopes reach routes that
 *  refuse non-admins anyway; offering them would only make useless tokens. */
export function scopesFor(isAdmin: boolean): Scope[] {
  return SCOPE_NAMES.filter((s) => isAdmin || !SCOPES[s].adminOnly);
}
