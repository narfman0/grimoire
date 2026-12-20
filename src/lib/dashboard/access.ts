// Who gets controls on which party card in the table view. The DM and a
// character's owner always may; everyone else follows the campaign's table
// permissions. The server enforces the same rule on every write
// ($lib/server/encounter/vitals-access) — this only decides what to show.

import type { TablePermissions } from './types';

export interface CardAccess {
  vitals: boolean;
  economy: boolean;
}

export function tableAccess(
  characterIds: readonly string[],
  viewer: { isDm: boolean; ownIds: readonly string[] },
  permissions: Pick<TablePermissions, 'editOthersVitals' | 'planForOthers'>
): Record<string, CardAccess> {
  const out: Record<string, CardAccess> = {};
  for (const id of characterIds) {
    const mine = viewer.isDm || viewer.ownIds.includes(id);
    out[id] = { vitals: mine || permissions.editOthersVitals, economy: mine || permissions.planForOthers };
  }
  return out;
}
