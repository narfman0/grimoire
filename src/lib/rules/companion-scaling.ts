// Owner-scaled companion statblocks.
//
// Some companions' statistics are written in terms of their controller:
// the 2024 Beast Master's primal companion (AC 13 + your WIS modifier,
// HP 5 × your ranger level, hits with your spell attack modifier), the
// Battle Smith's Steel Defender (HP 2 + your INT modifier + 5 × your
// artificer level, uses your Proficiency Bonus, its rend deals 1d8 + PB).
// The monster row holds the base block; a `CompanionScaling` declaration
// (row `data.ownerScaling`, overridden key-by-key by the companion entry's
// `scaling`) says which numbers come from the owner, and this module
// writes them onto the `monsterDerive` snapshot.
//
// Pure: no I/O; the input statblock is not mutated.

import { evaluateValue, type EvalContext } from './evaluate';
import type { MonsterDerived } from './monster-derive';
import { SKILL_ABILITY } from './skills';
import type { AbilityKey, CompanionScaling } from './types';

/** Owner numbers that aren't EvalContext tokens. */
export interface CompanionOwner {
  ctx: EvalContext;
  spellAttack: number | null | undefined;
  spellSaveDC: number | null | undefined;
}

const ABILITIES: readonly AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

function resolve(value: unknown, owner: CompanionOwner): number | undefined {
  if (value == null) return undefined;
  if (value === 'spellAttack') return owner.spellAttack ?? undefined;
  if (value === 'spellSaveDC') return owner.spellSaveDC ?? undefined;
  const v = evaluateValue(value, owner.ctx);
  return typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : undefined;
}

/** Merge the row's `ownerScaling` with the companion entry's `scaling`
 *  (entry keys win). Undefined when neither declares anything. */
export function mergeCompanionScaling(
  row: unknown,
  entry: CompanionScaling | undefined
): CompanionScaling | undefined {
  const base = row && typeof row === 'object' ? (row as CompanionScaling) : undefined;
  if (!base && !entry) return undefined;
  return { ...(base ?? {}), ...(entry ?? {}) };
}

function addFlat(dice: string, n: number): string {
  if (n === 0) return dice;
  return n > 0 ? `${dice} + ${n}` : `${dice} - ${-n}`;
}

/** Apply owner scaling to a derived monster statblock. */
export function applyCompanionScaling(
  block: MonsterDerived,
  scaling: CompanionScaling,
  owner: CompanionOwner
): MonsterDerived {
  const pb = resolve(scaling.proficiencyBonus ?? 'proficiencyBonus', owner) ?? block.proficiencyBonus;
  const out: MonsterDerived = {
    ...block,
    proficiencyBonus: pb,
    saves: { ...block.saves },
    skills: { ...block.skills }
  };
  const ac = resolve(scaling.ac, owner);
  if (ac !== undefined) out.ac = ac;
  const maxHp = resolve(scaling.maxHp, owner);
  if (maxHp !== undefined) out.maxHp = Math.max(1, maxHp);

  for (const ab of scaling.saveProficiencies ?? []) {
    if ((ABILITIES as readonly string[]).includes(ab)) out.saves[ab] = block.abilityMods[ab] + pb;
  }
  for (const skill of scaling.skillProficiencies ?? []) {
    const ab = SKILL_ABILITY[skill];
    if (ab) out.skills[skill] = block.abilityMods[ab] + pb;
  }

  const attackBonus = resolve(scaling.attackBonus, owner);
  const damageBonus = resolve(scaling.damageBonus, owner);
  const saveDC = resolve(scaling.saveDC, owner);
  const scaleActions = (actions: MonsterDerived['actions']) =>
    actions.map((a) => {
      const damage = a.damage?.map((d, i) => {
        // "1d8 + PB" → "1d8 + 4": the owner's PB, now the companion's.
        let dice = d.dice.replace(/\bPB\b/g, String(pb));
        if (i === 0 && damageBonus !== undefined) dice = addFlat(dice, damageBonus);
        return { ...d, dice };
      });
      const attacks = !!a.damage?.length && a.saveAbility === undefined;
      return {
        ...a,
        ...(damage ? { damage } : {}),
        ...(attacks && attackBonus !== undefined ? { attackBonus } : {}),
        ...(a.saveAbility !== undefined && saveDC !== undefined ? { saveDC } : {})
      };
    });
  out.actions = scaleActions(block.actions);
  out.reactions = scaleActions(block.reactions);
  return out;
}
