import { SCOPES, listApiTokens, scopesFor } from '$lib/server/auth/api-tokens';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
  const { user } = await parent();
  return {
    tokens: await listApiTokens(user.id),
    scopes: scopesFor(user.isAdmin).map((name) => ({ name, label: SCOPES[name].label, description: SCOPES[name].description }))
  };
};
