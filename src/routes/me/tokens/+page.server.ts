import { SCOPES, listApiTokens } from '$lib/server/auth/api-tokens';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
  const { user } = await parent();
  return {
    tokens: await listApiTokens(user.id),
    scopes: Object.entries(SCOPES).map(([name, s]) => ({ name, ...s }))
  };
};
