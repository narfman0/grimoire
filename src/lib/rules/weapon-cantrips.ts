// Weapon cantrips — spells cast through a weapon attack (Booming Blade,
// Green-Flame Blade, Shillelagh). A spell row opts in with
// `data.weaponCantrip` (see WeaponCantripDeclaration in ./types). Runs after
// action modifiers and weapon-mastery tagging, so a Shillelagh variant keeps
// everything the weapon attack already carries (+1 magic bonus, Dueling,
// mastery) and only the die and, when better, the ability change.

import type {
  AbilityKey,
  Action,
  CantripRider,
  ContentLookup,
  StatBlock,
  WeaponCantripDeclaration
} from './types';

const DICE_RE = /^\s*(\d+d\d+)/;

/** Dice for a damage part at a character level, honouring the cantrip
 *  `scalesWithCharacterLevel` steps (at5 / at11 / at17). */
export function scaledCantripDice(
  part: { dice: string; scalesWithCharacterLevel?: Record<string, string> },
  totalLevel: number
): string {
  const sc = part.scalesWithCharacterLevel;
  if (sc) {
    for (const min of [17, 11, 5]) {
      const v = sc[`at${min}`];
      if (totalLevel >= min && typeof v === 'string' && v.length > 0) return v;
    }
  }
  return part.dice;
}

function hasDice(formula: string): boolean {
  return /\d+d\d+/.test(formula) || (/^\d+$/.test(formula.trim()) && Number(formula) > 0);
}

/** "1d6+8" with die "1d12" → "1d12+8". */
function replaceLeadingDice(formula: string, dice: string): string {
  return DICE_RE.test(formula) ? formula.replace(DICE_RE, dice) : dice;
}

/** Add `delta` to the flat part of a "XdY+N" formula. */
function bumpFlat(formula: string, delta: number): string {
  if (delta === 0) return formula;
  const m = formula.match(/^(.*?)([+-]\d+)$/);
  const dice = m ? m[1] : formula;
  const flat = (m ? Number(m[2]) : 0) + delta;
  if (flat === 0) return dice;
  return flat > 0 ? `${dice}+${flat}` : `${dice}${flat}`;
}

function weaponMatches(
  decl: WeaponCantripDeclaration,
  action: Action,
  content: ContentLookup
): boolean {
  if (action.sourceContent.kind !== 'item') return false;
  if (action.type !== 'attack' || action.attackBonus == null) return false;
  if (decl.weapons === 'melee' || decl.weapons === 'ranged') return action.attackRange === decl.weapons;
  if (!Array.isArray(decl.weapons)) return false;
  const row = content(action.sourceContent);
  const base = typeof row?.data?.baseWeapon === 'string' ? (row.data.baseWeapon as string) : undefined;
  return decl.weapons.includes(action.sourceContent.slug) || (!!base && decl.weapons.includes(base));
}

/** Mutates `actions`: attaches riders to matching weapon attacks and
 *  appends die-replacing variants. Returns the appended actions. */
export function applyWeaponCantrips(
  actions: Action[],
  content: ContentLookup,
  stats: Pick<StatBlock, 'abilities' | 'spellcastingAbility' | 'totalLevel'>
): Action[] {
  const added: Action[] = [];
  const spellCasts = actions.filter((a) => a.sourceContent.kind === 'spell');
  const seen = new Set<string>();
  for (const cast of spellCasts) {
    const slug = cast.sourceContent.slug;
    if (seen.has(slug)) continue;
    seen.add(slug);
    const row = content({ kind: 'spell', slug });
    const decl = row?.data?.weaponCantrip as WeaponCantripDeclaration | undefined;
    if (!row || !decl || typeof decl !== 'object' || !decl.weapons) continue;
    const weapons = actions.filter((a) => weaponMatches(decl, a, content));

    if (Array.isArray(decl.riders) && decl.riders.length > 0) {
      const damage: CantripRider['damage'] = [];
      for (const r of decl.riders) {
        if (!r || typeof r.dice !== 'string' || typeof r.type !== 'string') continue;
        const formula = scaledCantripDice(r, stats.totalLevel);
        if (!hasDice(formula)) continue;
        damage.push({ formula, type: r.type, ...(r.label ? { label: r.label } : {}) });
      }
      if (damage.length > 0) {
        for (const w of weapons) {
          (w.cantripRiders ??= []).push({ spell: { kind: 'spell', slug }, name: row.name, damage });
        }
      }
    }

    if (decl.damageDie && typeof decl.damageDie.dice === 'string') {
      const die = scaledCantripDice(decl.damageDie, stats.totalLevel);
      for (const w of weapons) {
        const rolls = w.damageRolls ?? [];
        if (rolls.length === 0) continue;
        let attackBonus = w.attackBonus!;
        let first = replaceLeadingDice(rolls[0].formula, die);
        let attackAbility: AbilityKey | undefined = w.attackAbility;
        const spellAb = stats.spellcastingAbility;
        if (decl.ability === 'spellcasting-if-higher' && spellAb && w.attackAbility) {
          const delta = stats.abilities[spellAb].mod - stats.abilities[w.attackAbility].mod;
          if (delta > 0) {
            attackBonus += delta;
            first = bumpFlat(first, delta);
            attackAbility = spellAb;
          }
        }
        const weaponRow = content(w.sourceContent);
        const weaponName = weaponRow?.name ?? w.name.replace(/\s+Attack$/, '');
        const variant: Action = {
          ...w,
          id: `spell/${slug}/via/${w.id}`,
          sourceContent: { kind: 'spell', slug },
          name: `${row.name} Using ${weaponName}`,
          attackBonus,
          ...(attackAbility ? { attackAbility } : {}),
          damageRolls: [{ ...rolls[0], formula: first }, ...rolls.slice(1)],
          viaWeapon: { actionId: w.id, kind: w.sourceContent.kind, slug: w.sourceContent.slug, name: weaponName },
          appliedModifiers: [...(w.appliedModifiers ?? [])]
        };
        delete variant.cantripRiders;
        added.push(variant);
      }
    }
  }
  actions.push(...added);
  return added;
}
