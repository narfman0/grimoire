// Re-project a party member's flat display fields (currentHp, conditions,
// slot pips…) from a vitals snapshot — a live SSE event, or the table
// view's optimistic state (server snapshot + pending ops). Browser-safe.

import type { VitalsLimits, VitalsState } from '$lib/rules/vitals-ops';
import { slotKey } from '$lib/rules/vitals-ops';
import type { DashboardPartyMember } from './types';

export function memberWithVitals(
  m: DashboardPartyMember,
  vitals: VitalsState,
  limits: VitalsLimits | null = m.limits
): DashboardPartyMember {
  const spent = vitals.resourcesSpent;
  return {
    ...m,
    vitals,
    limits,
    currentHp: vitals.currentHp,
    tempHp: vitals.tempHp,
    maxHp: limits?.maxHp ?? m.maxHp,
    conditions: vitals.conditions,
    concentrating: vitals.concentrating?.label ?? null,
    deathSaves: vitals.deathSaves,
    spellSlots: m.spellSlots.map((s) => ({
      ...s,
      used: Math.min(s.max, spent[slotKey(s.level)] ?? 0)
    })),
    resources: m.resources.map((r) => {
      // `activation:<id>` rows read the activation's stored uses.
      if (r.id.startsWith('activation:')) {
        const id = r.id.slice('activation:'.length);
        const max = limits?.activations?.[id]?.usesMax;
        if (max == null) return r;
        return { ...r, max, current: Math.max(0, vitals.activations?.[id]?.usesRemaining ?? max) };
      }
      const max = limits?.resources[r.id];
      return max === undefined ? r : { ...r, max, current: Math.max(0, max - (spent[r.id] ?? 0)) };
    })
  };
}
