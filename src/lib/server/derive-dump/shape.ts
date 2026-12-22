// The flat, diffable summary of a derived character that `pnpm derive:dump`
// writes (scripts/derive-dump.mjs). One entry per character, the numbers a
// D&D Beyond sheet shows, so a sync can be checked against DDB field by
// field. Pure: Derived + document + lookup in, plain JSON out.
//
// Attacks and features come from the sheet's own view model
// (components/sheet/sheet-model), so the dump lists what the sheet renders.

import { featuresAndTraits, passiveScores, weaponAttackRows } from '$lib/components/sheet/sheet-model';
import type { AbilityKey, CharacterDocument, ContentLookup, Derived } from '$lib/rules/types';

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const EXTRA_SPEEDS = ['fly', 'swim', 'climb', 'burrow'] as const;

export interface DumpAttack {
  name: string;
  toHit: number | null;
  /** "1d8+3 slashing", parts joined with " + ". */
  damage: string;
  saveDc?: number;
}

export interface DumpEntry {
  name: string;
  level: number;
  classes: Array<{ slug: string; level: number; subclass?: string }>;
  ac: number;
  maxHp: number;
  initiative: number;
  proficiencyBonus: number;
  speeds: { walk: number; fly?: number; swim?: number; climb?: number; burrow?: number };
  abilities: Record<AbilityKey, { score: number; mod: number }>;
  saves: Record<AbilityKey, number>;
  skills: Record<string, number>;
  passives: { perception: number; investigation: number; insight: number };
  attacks: DumpAttack[];
  spellcasting: Array<{ source: string; ability: string; dc: number; attack: number }>;
  spellSlots: Record<string, number>;
  resources: Array<{ id: string; name: string; max: number }>;
  features: string[];
  warnings?: string[];
}

/** What the dump holds for a character derive() could not run on. */
export interface DumpError {
  name: string;
  error: string;
}

export function dumpShape(doc: CharacterDocument, d: Derived, lookup: ContentLookup): DumpEntry {
  const s = d.stats;

  const speeds: DumpEntry['speeds'] = { walk: s.speeds.walk ?? 0 };
  for (const k of EXTRA_SPEEDS) if ((s.speeds[k] ?? 0) > 0) speeds[k] = s.speeds[k];

  const abilities = {} as DumpEntry['abilities'];
  const saves = {} as DumpEntry['saves'];
  for (const a of ABILITIES) {
    abilities[a] = { score: s.abilities[a].score, mod: s.abilities[a].mod };
    saves[a] = s.saves[a].bonus;
  }
  const skills: Record<string, number> = {};
  for (const k of Object.keys(s.skills).sort()) skills[k] = s.skills[k].bonus;

  const p = passiveScores(s);

  const byId = new Map(d.actions.map((a) => [a.id, a]));
  const attacks: DumpAttack[] = [];
  for (const row of weaponAttackRows(d, lookup)) {
    const a = byId.get(row.id);
    if (!a) continue;
    attacks.push({
      name: row.name,
      toHit: a.attackBonus ?? null,
      damage: (a.damageRolls ?? []).map((r) => `${r.formula} ${r.type}`).join(' + '),
      ...(a.saveDC ? { saveDc: a.saveDC.value } : {})
    });
  }

  // derive() takes its one spellcasting block from the first class whose
  // class (or subclass) row declares `data.spellcasting`; name that class.
  const spellcasting: DumpEntry['spellcasting'] = [];
  if (s.spellcastingAbility && s.spellSaveDC != null && s.spellAttackBonus != null) {
    const caster = doc.classes.find(
      (c) =>
        lookup({ kind: 'class', slug: c.slug })?.data.spellcasting ||
        (c.subclass && lookup({ kind: 'subclass', slug: c.subclass })?.data.spellcasting)
    );
    spellcasting.push({
      source: caster?.slug ?? 'unknown',
      ability: s.spellcastingAbility,
      dc: s.spellSaveDC,
      attack: s.spellAttackBonus
    });
  }

  const spellSlots: Record<string, number> = {};
  for (const lvl of Object.keys(s.spellSlots).map(Number).sort((x, y) => x - y)) {
    if (s.spellSlots[lvl].max > 0) spellSlots[String(lvl)] = s.spellSlots[lvl].max;
  }

  const resources = new Map<string, { id: string; name: string; max: number }>();
  for (const r of [...d.resources, ...(d.classResources ?? [])]) {
    if (!resources.has(r.id)) resources.set(r.id, { id: r.id, name: r.name, max: r.max });
  }

  // Features & Traits as the sheet lists them, minus entries that are not
  // features: the subclass pick, the species' "Choices" line and the
  // background itself.
  const features = new Set<string>();
  for (const section of featuresAndTraits(doc, d, lookup)) {
    if (section.key === 'background') continue;
    for (const e of section.entries) {
      if (e.key === 'species:choices' || /^subclass:[^:]+$/.test(e.key)) continue;
      features.add(e.name);
    }
  }

  const warnings = d.validations.map((v) => `${v.severity === 'error' ? 'error ' : ''}${v.code}: ${v.message}`);

  return {
    name: doc.name,
    level: s.totalLevel,
    classes: doc.classes.map((c) => ({ slug: c.slug, level: c.level, ...(c.subclass ? { subclass: c.subclass } : {}) })),
    ac: s.ac,
    maxHp: s.hp.max,
    initiative: s.initiative,
    proficiencyBonus: s.proficiencyBonus,
    speeds,
    abilities,
    saves,
    skills,
    passives: { perception: p.perception, investigation: p.investigation, insight: p.insight },
    attacks,
    spellcasting,
    spellSlots,
    resources: [...resources.values()].sort((x, y) => x.id.localeCompare(y.id)),
    features: [...features].sort((x, y) => x.localeCompare(y)),
    ...(warnings.length > 0 ? { warnings } : {})
  };
}
