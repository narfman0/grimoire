// Pure view-model helpers for the character sheet's D&D-Beyond-parity
// sections (header, senses, carrying, inventory table, actions by economy,
// weapon attacks, features & traits). No Svelte, no fetch — everything is
// computed from the CharacterDocument, the serialized Derived and the
// content lookup, so it runs the same in the page, the fixture preview and
// unit tests.
//
// Display rule (AGENTS.md): nothing here reads pack `description` prose.
// Only names, slugs, numbers, sources and short labels we author.

import { costLabel, normalizeCost, slotForCost } from '$lib/rules/action-cost';
import { grantSummary } from '$lib/rules/grant-summary';
import { originFeatSlug } from '$lib/rules/derive';
import { slugify } from '$lib/rules/slug';
import type {
  ActionCost,
  CharacterDocument,
  ContentLookup,
  ContentRef,
  InventorySlot
} from '$lib/rules/types';

/** Slug → "Title Case" ("chronurgy-magic" → "Chronurgy Magic"). */
export function titleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

export function fmtMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function rowName(lookup: ContentLookup, kind: string, slug: string, authorUserId?: string | null): string {
  return lookup({ kind, slug, authorUserId: authorUserId ?? undefined })?.name ?? titleCase(slug);
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

export interface ClassLine {
  slug: string;
  name: string;
  level: number;
  subclassName: string | null;
}

export interface HeaderInfo {
  classes: ClassLine[];
  /** "Wizard 11" / "Fighter 5 / Wizard 2" — the CLASS & LEVEL box. */
  classLevel: string;
  species: string;
  background: string | null;
  /** "(Milestone)", "6,500 XP" or null when unset. */
  experience: string | null;
}

export function advancementLabel(doc: Pick<CharacterDocument, 'advancement'>): string | null {
  const a = doc.advancement;
  if (!a) return null;
  if (a.mode === 'milestone') return '(Milestone)';
  return `${(a.xp ?? 0).toLocaleString('en-US')} XP`;
}

export function headerInfo(doc: CharacterDocument, lookup: ContentLookup): HeaderInfo {
  const classes = doc.classes.map((c) => ({
    slug: c.slug,
    name: rowName(lookup, 'class', c.slug),
    level: c.level,
    subclassName: c.subclass ? rowName(lookup, 'subclass', c.subclass) : null
  }));
  const species = doc.subspecies
    ? rowName(lookup, 'subspecies', doc.subspecies.slug, doc.subspecies.authorUserId)
    : rowName(lookup, 'species', doc.species.slug, doc.species.authorUserId);
  return {
    classes,
    classLevel: classes.map((c) => `${c.name} ${c.level}`).join(' / '),
    species,
    background: doc.background
      ? rowName(lookup, 'background', doc.background.slug, doc.background.authorUserId)
      : null,
    experience: advancementLabel(doc)
  };
}

// ---------------------------------------------------------------------------
// Senses / carrying
// ---------------------------------------------------------------------------

interface SkillLike {
  bonus: number;
  passive?: number;
  advantage?: boolean;
  disadvantage?: boolean;
}

/** Passive score for a skill: 10 + bonus, ±5 for (dis)advantage. */
export function passiveScore(skill: SkillLike | undefined): number {
  if (!skill) return 10;
  if (typeof skill.passive === 'number') return skill.passive;
  let v = 10 + skill.bonus;
  if (skill.advantage && !skill.disadvantage) v += 5;
  else if (skill.disadvantage && !skill.advantage) v -= 5;
  return v;
}

export interface PassiveScores {
  perception: number;
  insight: number;
  investigation: number;
}

export function passiveScores(stats: {
  passivePerception: number;
  skills: Record<string, SkillLike>;
}): PassiveScores {
  return {
    perception: stats.passivePerception,
    insight: passiveScore(stats.skills.insight),
    investigation: passiveScore(stats.skills.investigation)
  };
}

/** Carrying-capacity multiplier by creature size (Tiny ½, Small/Medium 1,
 *  Large 2, Huge 4, Gargantuan 8). */
export function sizeMultiplier(size: string | null | undefined): number {
  switch ((size ?? 'medium').toLowerCase()) {
    case 'tiny':
      return 0.5;
    case 'large':
      return 2;
    case 'huge':
      return 4;
    case 'gargantuan':
      return 8;
    default:
      return 1;
  }
}

/** Encumbered threshold (carrying capacity, STR × 15) and Push/Drag/Lift
 *  (STR × 30), both scaled by size. */
export function carryingCapacity(
  str: number,
  size: string | null | undefined,
  traits: readonly string[] = []
) {
  // Powerful Build (Goliath, …): count as one size larger.
  const ladder = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
  let effective = (size ?? 'medium').toLowerCase();
  if (traits.includes('powerful-build')) {
    const i = ladder.indexOf(effective);
    effective = ladder[Math.min(ladder.length - 1, (i < 0 ? 2 : i) + 1)];
  }
  const m = sizeMultiplier(effective);
  return { encumbered: str * 15 * m, pushDragLift: str * 30 * m };
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

export interface InventoryRow {
  index: number;
  name: string;
  /** Content-row name when the slot carries a display-name override. */
  baseName: string | null;
  quantity: number;
  /** Per-unit weight in lb; null = unknown / weightless ("--"). */
  unitWeight: number | null;
  /** unitWeight × quantity; null when unitWeight is. */
  totalWeight: number | null;
  equipped: boolean;
  attuned: boolean;
  requiresAttunement: boolean;
  custom: boolean;
  missing: boolean;
  category: string | null;
  weaponType: string | null;
  slot: InventorySlot;
}

export function slotQuantity(slot: Pick<InventorySlot, 'quantity'>): number {
  const q = slot.quantity;
  return typeof q === 'number' && Number.isFinite(q) && q >= 0 ? Math.floor(q) : 1;
}

export function inventoryRows(doc: CharacterDocument, lookup: ContentLookup): InventoryRow[] {
  return doc.inventory.map((slot, index) => {
    const custom = slot.contentKind === 'custom';
    const row = custom
      ? undefined
      : lookup({ kind: slot.contentKind, slug: slot.contentSlug, authorUserId: slot.authorUserId ?? undefined });
    const data = (row?.data ?? {}) as Record<string, unknown>;
    const quantity = slotQuantity(slot);
    const rowWeight = typeof data.weight === 'number' ? data.weight : null;
    const unitWeight = typeof slot.weight === 'number' ? slot.weight : rowWeight;
    const baseName = row?.name ?? (custom ? null : titleCase(slot.contentSlug));
    const name = slot.name?.trim() ? slot.name : (baseName ?? titleCase(slot.contentSlug));
    return {
      index,
      name,
      baseName: slot.name?.trim() && baseName && baseName !== slot.name ? baseName : null,
      quantity,
      unitWeight: unitWeight && unitWeight > 0 ? unitWeight : null,
      totalWeight: unitWeight && unitWeight > 0 ? unitWeight * quantity : null,
      equipped: slot.equipped,
      attuned: slot.attuned,
      requiresAttunement: !!data.requiresAttunement,
      custom,
      missing: !custom && !row,
      category: typeof data.category === 'string' ? data.category : null,
      weaponType: typeof data.weaponType === 'string' ? data.weaponType : null,
      slot
    };
  });
}

/** Inventory order for display: loose items first, then each container's
 *  (in order of first use). `heading` is set on a container's first row. */
export function inventoryByContainer(
  rows: InventoryRow[]
): Array<{ row: InventoryRow; heading: { name: string; count: number } | null }> {
  const groups = new Map<string, InventoryRow[]>([['', []]]);
  for (const r of rows) {
    const key = r.slot.container?.trim() ?? '';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].flatMap(([name, list]) =>
    list.map((row, i) => ({ row, heading: name && i === 0 ? { name, count: list.length } : null }))
  );
}

export function totalCarriedWeight(rows: InventoryRow[]): number {
  const sum = rows.reduce((acc, r) => acc + (r.totalWeight ?? 0), 0);
  return Math.round(sum * 100) / 100;
}

export function fmtWeight(lb: number | null): string {
  if (lb == null || lb <= 0) return '--';
  return `${Number.isInteger(lb) ? lb : Math.round(lb * 100) / 100} lb.`;
}

export const COINS = ['cp', 'sp', 'ep', 'gp', 'pp'] as const;
export type Coin = (typeof COINS)[number];

// ---------------------------------------------------------------------------
// Actions grouped by action economy
// ---------------------------------------------------------------------------

/** The PDF's "Standard Actions" line — the generic actions every creature
 *  has (2024 rules). Static reference only. */
export const STANDARD_ACTIONS = [
  'Attack',
  'Magic',
  'Dash',
  'Disengage',
  'Dodge',
  'Help',
  'Hide',
  'Ready',
  'Search',
  'Utilize',
  'Opportunity Attack',
  'Grapple',
  'Shove',
  'Improvise',
  'Two-Weapon Fighting',
  'Interact with an Object',
  'Study',
  'Influence'
] as const;

export type EconomyGroup = 'action' | 'bonus' | 'reaction' | 'other';

export const ECONOMY_GROUPS: Array<{ key: EconomyGroup; label: string }> = [
  { key: 'action', label: 'Actions' },
  { key: 'bonus', label: 'Bonus Actions' },
  { key: 'reaction', label: 'Reactions' },
  { key: 'other', label: 'Other' }
];

export function economyGroupOf(cost: unknown): EconomyGroup {
  const slot = slotForCost(normalizeCost(cost) as ActionCost);
  return slot === 'action' || slot === 'bonus' || slot === 'reaction' ? slot : 'other';
}

/** PDF-style economy label: "1 Action", "1 Bonus Action", "Special"… */
export function costText(cost: unknown): string {
  if (cost == null || cost === 'none') return '';
  if (cost === 'action') return '1 Action';
  if (cost === 'bonus') return '1 Bonus Action';
  if (cost === 'reaction') return '1 Reaction';
  if (cost === 'special') return 'Special';
  if (cost === 'free') return 'Free';
  return costLabel(cost);
}

const PER_LABEL: Record<string, string> = {
  'long-rest': 'Long Rest',
  'short-rest': 'Short Rest',
  day: 'Day',
  dawn: 'Dawn',
  turn: 'Turn',
  round: 'Round'
};

export function perLabel(per: string | null | undefined): string {
  if (!per) return '';
  // Once-per-activation pools ("1 / Rage"): 'activation:<id>', and the
  // older 'rage-instance' spelling.
  if (per === 'rage-instance') return 'Rage';
  if (per.startsWith('activation:')) return titleCase(per.slice('activation:'.length));
  return PER_LABEL[per] ?? titleCase(per);
}

/** "5 / Long Rest" */
export function usesLabel(max: number, per: string | null | undefined): string {
  return `${max} / ${perLabel(per)}`;
}

/** A resource pool's cadence for the Resources panel: "Long Rest", or
 *  "per Rage" for a once-per-activation pool (it read "activation:rage"). */
export function resourcePerLabel(per: string | null | undefined): string {
  if (per && (per === 'rage-instance' || per.startsWith('activation:'))) return `per ${perLabel(per)}`;
  return perLabel(per);
}

/** Activations the encounter planner can schedule as an action / bonus
 *  action ("Rage (start)"), with why one can't be picked now. Their plan
 *  id is `activation:<id>`; starting it stays the Activations panel's job. */
export function activationPlanChoices(
  activations: ReadonlyArray<ActivationLike>,
  docActivations?: Record<string, { active?: boolean }>
): Array<{ id: string; name: string; cost: unknown; unavailable: boolean }> {
  const out: Array<{ id: string; name: string; cost: unknown; unavailable: boolean }> = [];
  for (const a of activations) {
    if (a.active) continue;
    const slot = slotForCost(normalizeCost(a.cost as ActionCost));
    if (slot !== 'action' && slot !== 'bonus') continue;
    const needs = a.requiresActivation && !docActivations?.[a.requiresActivation]?.active;
    out.push({
      id: `activation:${a.id}`,
      name: `${a.name} (start)`,
      cost: a.cost,
      unavailable: a.usesRemaining === 0 || !!a.blocked || !!needs
    });
  }
  return out;
}

export interface EconomyEntry {
  key: string;
  name: string;
  /** "5 / Long Rest" etc. */
  uses: string | null;
  /** Remaining uses when the entry is use-counted. */
  remaining: number | null;
  /** "1 Action", "Special"… */
  cost: string;
  /** Attack / save summary for attack-ish entries ("+9", "DC 17 CON"). */
  summary: string | null;
  source: { kind: string; slug: string };
  /** Backing action id, for entries that are a derived Action. */
  actionId?: string;
}

interface ActionLike {
  id: string;
  name: string;
  type: string;
  cost: unknown;
  sourceContent: { kind: string; slug: string };
  attackBonus?: number;
  saveDC?: { ability: string; value: number };
  damageRolls?: Array<{ formula: string; type: string }>;
  spendsResource?: string;
  /** Why it can't be used now (a spell while raging). */
  unavailable?: string;
  advantage?: boolean;
  /** The inventory slot's own name for an item action (see Action.itemLabel). */
  itemLabel?: string;
  /** Weapon-cantrip riders on a weapon attack (Booming Blade). */
  cantripRiders?: Array<{ name: string; damage: Array<{ formula: string; type: string }> }>;
  /** Set on a weapon-cantrip attack variant (Shillelagh Using Colossus). */
  viaWeapon?: { slug: string; name: string };
  /** See the same fields on Action. */
  healing?: string;
  versatile?: { damageRolls: Array<{ formula: string; type: string }> };
  imbuedBy?: { spell: { slug: string }; name: string; damageTypeOptions?: string[] };
  castingAbility?: string;
}

interface ResourceLike {
  id: string;
  name: string;
  max: number;
  used: number;
  per: string;
  sourceContent: { kind: string; slug: string };
  cost?: unknown;
}

interface TriggerLike {
  id: string;
  name: string;
  sourceContent: { kind: string; slug: string };
  limit?: { per: string; uses: number };
  cost?: unknown;
  grants?: { type: string; [k: string]: unknown };
}

interface ActivationLike {
  id: string;
  name: string;
  sourceContent: { kind: string; slug: string };
  cost?: unknown;
  usesMax: number | null;
  usesRemaining: number | null;
  refreshOn: string | null;
  shortRestRecovery?: number;
  blocked?: string;
  requiresActivation?: string;
  active?: boolean;
  condition?: string;
  endCost?: unknown;
  startLabel?: string;
  endLabel?: string;
}

/** Abbreviated save ability ("dexterity" → "DEX"). */
export function abilityAbbr(ability: string): string {
  return ability.slice(0, 3).toUpperCase();
}

function actionSummary(a: ActionLike): string | null {
  const parts: string[] = [];
  if (a.attackBonus != null) parts.push(`${fmtMod(a.attackBonus)} to hit`);
  if (a.saveDC) parts.push(`DC ${a.saveDC.value} ${abilityAbbr(a.saveDC.ability)}`);
  if (a.damageRolls?.length) parts.push(a.damageRolls.map((r) => `${r.formula} ${r.type}`).join(' + '));
  return parts.length ? parts.join(' · ') : null;
}

/** Feature/feat/species/item entries for the Actions panel, bucketed by
 *  action economy like the D&D Beyond sheet: feature activities (with
 *  their use pools), use-counted features (Momentary Stasis), toggled
 *  activations (Shell Defense withdraw / emerge), and triggers (Chronal
 *  Shift, a reaction). Spell casts are left to the spell list. */
export function actionsByEconomy(derived: {
  actions: ActionLike[];
  resources: ResourceLike[];
  triggers: TriggerLike[];
  availableActivations?: ActivationLike[];
}): Record<EconomyGroup, EconomyEntry[]> {
  const out: Record<EconomyGroup, EconomyEntry[]> = { action: [], bonus: [], reaction: [], other: [] };
  const seen = new Set<string>();
  const resourceById = new Map(derived.resources.map((r) => [r.id, r]));

  // Keyed {#each} blocks throw on a repeated key and blank the whole sheet,
  // so one action id lists once.
  const actionIds = new Set<string>();
  for (const a of derived.actions) {
    if (actionIds.has(a.id)) continue;
    actionIds.add(a.id);
    if (a.sourceContent.kind === 'spell') continue;
    if (a.type === 'cast-spell') continue;
    // Weapon/natural attacks live in the weapon attacks table.
    if (a.type === 'attack' && a.attackBonus != null) continue;
    const pool =
      resourceById.get(a.id) ??
      (a.spendsResource ? resourceById.get(a.spendsResource) : undefined);
    if (pool) seen.add(pool.id);
    out[economyGroupOf(a.cost)].push({
      key: `action:${a.id}`,
      name: a.name,
      uses: pool ? usesLabel(pool.max, pool.per) : null,
      remaining: pool ? pool.max - pool.used : null,
      cost: costText(a.cost),
      summary: actionSummary(a),
      source: a.sourceContent,
      actionId: a.id
    });
  }

  for (const act of derived.availableActivations ?? []) {
    const uses =
      act.usesMax != null
        ? `${usesLabel(act.usesMax, act.refreshOn)}${
            act.shortRestRecovery ? ` (${act.shortRestRecovery} back per Short Rest)` : ''
          }`
        : null;
    // Toggles whose end costs something different (Shell Defense: withdraw
    // = action, emerge = bonus action) list both halves where they fall.
    const halves: Array<{ suffix: string; cost: unknown }> =
      act.endCost != null && act.endCost !== act.cost
        ? [
            { suffix: `: ${act.startLabel ?? 'Start'}`, cost: act.cost },
            { suffix: `: ${act.endLabel ?? 'End'}`, cost: act.endCost }
          ]
        : [{ suffix: '', cost: act.cost }];
    for (const [i, h] of halves.entries()) {
      out[economyGroupOf(h.cost)].push({
        key: `activation:${act.id}:${i}`,
        name: `${act.name}${h.suffix}`,
        uses: i === 0 ? uses : null,
        remaining: i === 0 ? act.usesRemaining : null,
        cost: costText(h.cost),
        summary: null,
        source: act.sourceContent
      });
    }
  }

  for (const t of derived.triggers) {
    const pool = derived.resources.find(
      (r) => r.id === `trigger/${t.sourceContent.slug}/${t.id}`
    );
    if (pool) seen.add(pool.id);
    const cost = t.cost ?? 'reaction';
    out[economyGroupOf(cost)].push({
      key: `trigger:${t.id}`,
      name: t.name,
      uses: pool ? usesLabel(pool.max, pool.per) : t.limit ? usesLabel(t.limit.uses, t.limit.per) : null,
      remaining: pool ? pool.max - pool.used : null,
      cost: costText(cost),
      summary: grantSummary(t.grants) || null,
      source: t.sourceContent
    });
  }

  // Remaining use-counted pools that no action/trigger claimed (Momentary
  // Stasis, Arcane Abeyance, granted sorcery points…).
  for (const r of derived.resources) {
    if (seen.has(r.id)) continue;
    if (out.action.concat(out.bonus, out.reaction, out.other).some((e) => e.key === `action:${r.id}`)) continue;
    if (r.id.startsWith('item/') || r.id.startsWith('free-cast/')) continue;
    out[economyGroupOf(r.cost ?? 'special')].push({
      key: `resource:${r.id}`,
      name: r.name,
      uses: usesLabel(r.max, r.per),
      remaining: r.max - r.used,
      cost: costText(r.cost ?? 'special'),
      summary: null,
      source: r.sourceContent
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Weapon attacks & cantrips
// ---------------------------------------------------------------------------

export interface AttackRow {
  id: string;
  name: string;
  /** "+9" or "DEX 17" (save cantrips). */
  hit: string;
  damage: string;
  notes: string;
  /** Damage when a Versatile weapon is swung with two hands. */
  versatile?: string;
  /** The spell currently on the weapon (Shillelagh). */
  imbuedBy?: string;
  /** Why it can't be used right now (a cantrip while raging). */
  unavailable?: string;
  /** The attack roll has Advantage (Reckless Attack on). */
  advantage?: boolean;
}

function componentsShort(components: unknown): string {
  return spellComponentLetters(components).join('/');
}

/** Spell component letters (["V","S","M"]) from either authored shape:
 *  `["v","s","m"]` or `{ verbal, somatic, material }`. */
export function spellComponentLetters(components: unknown): string[] {
  if (Array.isArray(components)) {
    return components
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim()[0]?.toUpperCase() ?? '')
      .filter((c) => c === 'V' || c === 'S' || c === 'M');
  }
  if (components && typeof components === 'object') {
    const c = components as Record<string, unknown>;
    const out: string[] = [];
    if (c.verbal || c.v) out.push('V');
    if (c.somatic || c.s) out.push('S');
    if (c.material || c.m) out.push('M');
    return out;
  }
  return [];
}

function stripCast(name: string): string {
  return name.replace(/^Cast\s+/, '').replace(/\s+Attack$/, '');
}

/** "two-handed" → "Two-Handed" (hyphens kept, unlike titleCase). */
function propertyLabel(p: string): string {
  return p
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join('-');
}

/** "Range (30/120)" from a `{ normal, long }` range block. */
function rangeNote(range: unknown): string | null {
  if (!range || typeof range !== 'object') return null;
  const r = range as { normal?: unknown; long?: unknown };
  if (typeof r.normal !== 'number') return null;
  return typeof r.long === 'number' ? `Range (${r.normal}/${r.long})` : `Range (${r.normal})`;
}

/** Weapon Attacks & Cantrips: equipped weapons and natural weapons
 *  (attack actions sourced from items / features / species), plus cantrip
 *  attacks and save cantrips with their scaled dice. Weapon notes follow
 *  the PDF: charges, category, properties, mastery, range, then any
 *  weapon-cantrip riders ("Booming Blade: 2d8 Thunder, 3d8 Thunder"). */
export function weaponAttackRows(
  derived: { actions: ActionLike[]; resources?: ResourceLike[] },
  lookup: ContentLookup | null
): AttackRow[] {
  const rows: AttackRow[] = [];
  for (const a of derived.actions) {
    const kind = a.sourceContent.kind;
    const row = lookup?.({ kind, slug: a.sourceContent.slug });
    const data = (row?.data ?? {}) as Record<string, unknown>;
    const damage = rollsText(a.damageRolls ?? []);
    if (kind === 'spell') {
      const level = typeof data.level === 'number' ? data.level : null;
      if (level !== 0) continue;
      if (a.attackBonus == null && !a.saveDC) continue;
      if (!damage) continue;
      const dur = spellDurationLabels(data.duration, data.concentration === true);
      rows.push({
        id: a.id,
        name: a.viaWeapon ? a.name : (row?.name ?? stripCast(a.name)),
        hit: a.attackBonus != null ? fmtMod(a.attackBonus) : `${abilityAbbr(a.saveDC!.ability)} ${a.saveDC!.value}`,
        damage,
        notes: a.viaWeapon
          ? [dur.short ? `D: ${dur.short}` : null, componentsShort(data.components) || null].filter(Boolean).join(', ')
          : componentsShort(data.components),
        ...(a.unavailable ? { unavailable: a.unavailable } : {})
      });
      continue;
    }
    if (a.type === 'cast-spell' && kind === 'item') {
      // An item's at-will damaging cantrip (Lunar Dragon Raiment's Ray of
      // Frost) sits with the cantrip attacks, as on the PDF.
      if ((a.attackBonus == null && !a.saveDC) || !damage) continue;
      const actId = a.id.slice(`item/${a.sourceContent.slug}/`.length);
      const acts = Array.isArray(data.activities) ? (data.activities as Array<Record<string, unknown>>) : [];
      const spellSlug = (acts.find((x) => x?.id === actId)?.spell as { slug?: unknown } | undefined)?.slug;
      const spell = typeof spellSlug === 'string' ? lookup?.({ kind: 'spell', slug: spellSlug }) : undefined;
      if (!spell || spell.data.level !== 0) continue;
      rows.push({
        id: a.id,
        name: spell.name,
        hit: a.attackBonus != null ? fmtMod(a.attackBonus) : `${abilityAbbr(a.saveDC!.ability)} ${a.saveDC!.value}`,
        damage,
        notes: componentsShort(spell.data.components),
        ...(a.unavailable ? { unavailable: a.unavailable } : {})
      });
      continue;
    }
    if (a.attackBonus == null) continue;
    if (a.type !== 'attack' && a.type !== 'weapon-attack') continue;
    const notes: string[] = [];
    if (kind === 'item') {
      const charges = derived.resources?.find((r) => r.id === `item/${a.sourceContent.slug}/charges`);
      if (charges) notes.push(`${charges.max - charges.used}/${charges.max} Charges`);
      const wt = typeof data.weaponType === 'string' ? data.weaponType : '';
      if (wt) notes.push(titleCase(wt.split('-')[0]));
      for (const p of Array.isArray(data.properties) ? data.properties : []) {
        if (typeof p === 'string') notes.push(propertyLabel(p));
      }
      if (typeof data.mastery === 'string' && data.mastery) notes.push(titleCase(data.mastery));
      const range = rangeNote(data.thrownRange) ?? rangeNote(data.range);
      if (range) notes.push(range);
    }
    if (a.imbuedBy) {
      const types = [a.damageRolls?.[0]?.type, ...(a.imbuedBy.damageTypeOptions ?? [])].filter(Boolean) as string[];
      notes.push('Magical');
      if (types.length > 1) notes.push(types.map(titleCase).join(' or '));
    }
    for (const rider of a.cantripRiders ?? []) {
      notes.push(`${rider.name}: ${rider.damage.map((d) => `${d.formula} ${titleCase(d.type)}`).join(', ')}`);
    }
    rows.push({
      id: a.id,
      name: kind === 'item' ? (a.itemLabel ?? row?.name ?? stripCast(a.name)) : stripCast(a.name),
      hit: fmtMod(a.attackBonus),
      damage,
      notes: notes.join(', '),
      ...(a.versatile ? { versatile: rollsText(a.versatile.damageRolls) } : {}),
      ...(a.imbuedBy ? { imbuedBy: a.imbuedBy.name } : {}),
      ...(a.advantage ? { advantage: true } : {})
    });
  }
  // Weapons first (PDF order: equipped weapons, cantrips, natural weapons
  // as they appear); keep derive order within each.
  return rows;
}

// ---------------------------------------------------------------------------
// Features & traits
// ---------------------------------------------------------------------------

/** Short book labels for well-known source slugs; anything else is
 *  title-cased. */
const SOURCE_ABBR: Record<string, string> = {
  'srd-5.2': 'SRD 5.2',
  'srd-5.1': 'SRD 5.1',
  'players-handbook-2024': 'PHB 2024',
  'players-handbook-2014': 'PHB',
  'dungeon-master-guide-2024': 'DMG 2024',
  'dungeon-masters-guide-2014': 'DMG',
  'explorers-guide-to-wildemount': 'EGtW',
  'monsters-of-the-multiverse': 'MotM',
  'tashas-cauldron-of-everything': 'TCoE',
  'xanathars-guide-to-everything': 'XGtE',
  'elemental-evil-players-companion': 'EEPC',
  'fizbans-treasury-of-dragons': 'FToD',
  'forgotten-realms-heroes-of-the-forgotten-kingdoms': 'FRHoF'
};

export function sourceLabel(source: string | null | undefined): string {
  if (!source) return '';
  return SOURCE_ABBR[source] ?? titleCase(source);
}

export interface FeatureEntry {
  key: string;
  name: string;
  source: string;
  /** Class / subclass level the feature arrives at. */
  level: number | null;
  /** "5 / Long Rest", "1 Action", "Special"… */
  badges: string[];
  /** Chosen options ("Expertise: Arcana", "Extended Spell"). */
  choices: string[];
}

export interface FeatureSection {
  key: string;
  title: string;
  entries: FeatureEntry[];
}

interface FeatureDerived {
  resources: ResourceLike[];
  triggers: TriggerLike[];
  actions: ActionLike[];
  availableActivations?: ActivationLike[];
}

/** "skillProficiency: { skill: 'survival' }" → "Skill: Survival" etc. */
export function describeChoices(
  choices: Record<string, unknown> | undefined | null,
  lookup: ContentLookup
): string[] {
  if (!choices) return [];
  const out: string[] = [];
  const label = (s: unknown) => (typeof s === 'string' ? titleCase(s) : '');
  for (const [key, raw] of Object.entries(choices)) {
    if (!raw || typeof raw !== 'object') continue;
    const v = raw as Record<string, unknown>;
    switch (key) {
      case 'asi':
        if (v.ability) out.push(`+${typeof v.bonus === 'number' ? v.bonus : 1} ${String(v.ability).toUpperCase()}`);
        break;
      case 'asis':
        for (const a of Array.isArray(raw) ? (raw as Array<{ ability?: string; bonus?: number }>) : []) {
          if (a.ability) out.push(`+${a.bonus ?? 1} ${a.ability.toUpperCase()}`);
        }
        break;
      case 'skillProficiency':
        if (v.skill) out.push(`Skill: ${label(v.skill)}`);
        break;
      case 'expertise':
        if (v.skill) out.push(`Expertise: ${label(v.skill)}`);
        break;
      case 'savingThrow':
        if (v.ability) out.push(`Save: ${String(v.ability).toUpperCase()}`);
        break;
      case 'language':
        if (v.language) out.push(`Language: ${label(v.language)}`);
        break;
      case 'toolProficiency':
        if (v.tool) out.push(`Tool: ${label(v.tool)}`);
        break;
      case 'spell':
        for (const s of Array.isArray(v.spells) ? v.spells : []) {
          if (typeof s === 'string') out.push(rowName(lookup, 'spell', s));
        }
        break;
      case 'feature': {
        const picks = Array.isArray(v.features) ? v.features : v.feature ? [v.feature] : [];
        for (const f of picks) if (typeof f === 'string') out.push(rowName(lookup, 'feature', f));
        break;
      }
      case 'modifierFromChoice': {
        const picks = Array.isArray(v.options) ? v.options : v.option ? [v.option] : [];
        for (const f of picks) if (typeof f === 'string') out.push(titleCase(f));
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function badgesFor(slug: string, kind: string, derived: FeatureDerived): string[] {
  const badges: string[] = [];
  const match = (s: { kind: string; slug: string }) => s.slug === slug && s.kind === kind;
  for (const r of derived.resources) {
    if (!match(r.sourceContent)) continue;
    badges.push(`${r.name !== titleCase(slug) && !r.name.startsWith(titleCase(slug)) ? `${r.name}: ` : ''}${usesLabel(r.max, r.per)}`);
  }
  const costs = new Set<string>();
  for (const a of derived.availableActivations ?? []) {
    if (!match(a.sourceContent)) continue;
    const c = costText(a.cost);
    if (c) costs.add(a.endCost != null && a.endCost !== a.cost ? `${a.startLabel ?? 'Start'}: ${c}` : c);
    if (a.endCost != null && a.endCost !== a.cost) costs.add(`${a.endLabel ?? 'End'}: ${costText(a.endCost)}`);
  }
  for (const a of derived.actions) {
    if (!match(a.sourceContent)) continue;
    const c = costText(a.cost);
    if (c && c !== 'Free') costs.add(c);
  }
  for (const t of derived.triggers) {
    if (match(t.sourceContent)) costs.add(costText(t.cost ?? 'reaction'));
  }
  for (const r of derived.resources) {
    if (match(r.sourceContent) && r.cost != null) {
      const c = costText(r.cost);
      if (c && c !== 'Free') costs.add(c);
    }
  }
  return [...badges, ...costs];
}

/** Every class feature (by class, with level), subclass feature, species
 *  trait and feat the character has — names, sources, levels, use pools,
 *  action costs and chosen options. No description prose. */
export function featuresAndTraits(
  doc: CharacterDocument,
  derived: FeatureDerived,
  lookup: ContentLookup
): FeatureSection[] {
  const sections: FeatureSection[] = [];

  for (const c of doc.classes) {
    const classRow = lookup({ kind: 'class', slug: c.slug });
    const className = classRow?.name ?? titleCase(c.slug);
    const entries: FeatureEntry[] = [];
    const seen = new Set<string>();
    const featureRefs = (classRow?.data.features as Array<string | { slug: string; level?: number }> | undefined) ?? [];
    for (const f of featureRefs) {
      const slug = typeof f === 'string' ? f : f?.slug;
      const level = typeof f === 'string' ? 1 : (f?.level ?? 1);
      if (!slug || level > c.level || seen.has(slug)) continue;
      seen.add(slug);
      const row = lookup({ kind: 'feature', slug });
      entries.push({
        key: `class:${c.slug}:${slug}`,
        name: row?.name ?? titleCase(slug),
        source: sourceLabel(row?.source ?? classRow?.source),
        level,
        badges: badgesFor(slug, 'feature', derived),
        choices: describeChoices(doc.featureChoices?.[slug] as Record<string, unknown> | undefined, lookup)
      });
    }
    // The subclass pick itself, then its features.
    if (c.subclass) {
      const subRow = lookup({ kind: 'subclass', slug: c.subclass });
      const subName = subRow?.name ?? titleCase(c.subclass);
      const subRefs: Array<{ slug: string; name?: string; level: number }> = [];
      for (const f of (subRow?.data.features as Array<string | { slug: string; level?: number }> | undefined) ?? []) {
        const slug = typeof f === 'string' ? f : f?.slug;
        if (slug) subRefs.push({ slug, level: typeof f === 'string' ? 1 : (f.level ?? 1) });
      }
      for (const f of (subRow?.data.subclassFeatures as Array<{ name?: string; level?: number }> | undefined) ?? []) {
        if (f?.name) subRefs.push({ slug: slugify(f.name), name: f.name, level: f.level ?? 1 });
      }
      const subEntries: FeatureEntry[] = [];
      const subSeen = new Set<string>();
      for (const f of subRefs.sort((a, b) => a.level - b.level)) {
        if (f.level > c.level || subSeen.has(f.slug)) continue;
        subSeen.add(f.slug);
        // The 5etools shape repeats the subclass's own name as an intro
        // "feature"; it carries no mechanics of its own.
        if (f.slug === c.subclass) continue;
        const row = lookup({ kind: 'feature', slug: f.slug });
        subEntries.push({
          key: `subclass:${c.subclass}:${f.slug}`,
          name: row?.name ?? f.name ?? titleCase(f.slug),
          source: sourceLabel(row?.source ?? subRow?.source),
          level: f.level,
          badges: badgesFor(f.slug, 'feature', derived),
          choices: describeChoices(doc.subclassChoices?.[f.slug] as Record<string, unknown> | undefined, lookup)
        });
      }
      entries.push({
        key: `subclass:${c.subclass}`,
        name: `${subName}`,
        source: sourceLabel(subRow?.source),
        level: null,
        badges: ['Subclass'],
        choices: []
      });
      entries.push(...subEntries);
    }
    sections.push({ key: `class:${c.slug}`, title: `${className} Features`, entries });
  }

  if (doc.optionalFeatures?.length) {
    sections.push({
      key: 'optional',
      title: 'Optional Features',
      entries: doc.optionalFeatures.map((f, i) => {
        const row = lookup({ kind: 'feature', slug: f.slug, authorUserId: f.authorUserId ?? undefined });
        return {
          key: `optional:${f.slug}:${i}`,
          name: row?.name ?? titleCase(f.slug),
          source: sourceLabel(row?.source),
          level: null,
          badges: badgesFor(f.slug, 'feature', derived),
          choices: []
        };
      })
    });
  }

  // Species traits: the row's named traits plus any feature rows it pulls
  // in (deduped by name).
  const speciesRef = doc.subspecies ?? doc.species;
  const speciesRow = lookup({ kind: speciesRef.kind, slug: speciesRef.slug, authorUserId: speciesRef.authorUserId ?? undefined });
  const baseSpeciesRow = doc.subspecies ? lookup({ kind: 'species', slug: doc.species.slug }) : undefined;
  const speciesName = speciesRow?.name ?? titleCase(speciesRef.slug);
  const traitEntries: FeatureEntry[] = [];
  const traitNames = new Set<string>();
  for (const row of [baseSpeciesRow, speciesRow]) {
    if (!row) continue;
    for (const slug of (row.data.features as string[] | undefined) ?? []) {
      if (typeof slug !== 'string') continue;
      const fr = lookup({ kind: 'feature', slug });
      const name = fr?.name ?? titleCase(slug);
      if (traitNames.has(name.toLowerCase())) continue;
      traitNames.add(name.toLowerCase());
      traitEntries.push({
        key: `species:${slug}`,
        name,
        source: sourceLabel(fr?.source ?? row.source),
        level: null,
        badges: badgesFor(slug, 'feature', derived),
        choices: []
      });
    }
    for (const t of (row.data.traits as Array<{ name?: string }> | undefined) ?? []) {
      if (!t?.name || traitNames.has(t.name.toLowerCase())) continue;
      traitNames.add(t.name.toLowerCase());
      traitEntries.push({
        key: `species:trait:${t.name}`,
        name: t.name,
        source: sourceLabel(row.source),
        level: null,
        badges: [],
        choices: []
      });
    }
  }
  const speciesChoices = [
    ...describeChoices(doc.species.choices as Record<string, unknown> | undefined, lookup),
    ...describeChoices(doc.subspecies?.choices as Record<string, unknown> | undefined, lookup)
  ];
  if (speciesChoices.length > 0) {
    traitEntries.unshift({
      key: 'species:choices',
      name: 'Choices',
      source: sourceLabel(speciesRow?.source),
      level: null,
      badges: [],
      choices: speciesChoices
    });
  }
  sections.push({ key: 'species', title: `${speciesName} Species Traits`, entries: traitEntries });

  if (doc.background) {
    const bg = lookup({ kind: 'background', slug: doc.background.slug, authorUserId: doc.background.authorUserId ?? undefined });
    sections.push({
      key: 'background',
      title: 'Background',
      entries: [
        {
          key: `background:${doc.background.slug}`,
          name: bg?.name ?? titleCase(doc.background.slug),
          source: sourceLabel(bg?.source),
          level: null,
          badges: badgesFor(doc.background.slug, 'background', derived),
          choices: describeChoices(doc.background.choices as Record<string, unknown> | undefined, lookup)
        }
      ]
    });
  }

  // The background's origin feat applies without a `feats` entry.
  const origin = originFeatSlug(doc, lookup);
  const featRefs: ContentRef[] = origin ? [{ kind: 'feat', slug: origin }, ...doc.feats] : doc.feats;
  sections.push({
    key: 'feats',
    title: 'Feats',
    entries: featRefs.map((f, i) => {
      const row = lookup({ kind: 'feat', slug: f.slug, authorUserId: f.authorUserId ?? undefined });
      return {
        // Index too: a feat taken twice (Ability Score Improvement at 4
        // and 8) gave duplicate {#each} keys, which crashed the sheet.
        key: `feat:${f.slug}:${f.authorUserId ?? ''}:${i}`,
        name: row?.name ?? titleCase(f.slug),
        source: sourceLabel(row?.source),
        level: null,
        badges: badgesFor(f.slug, 'feat', derived),
        choices: describeChoices(f.choices as Record<string, unknown> | undefined, lookup)
      };
    })
  });
  return sections;
}

// ---------------------------------------------------------------------------
// Spell list
// ---------------------------------------------------------------------------

/** Casting time → "1A", "1BA", "1R", "10m", "1h"; rituals add the 10
 *  minute ritual tail ("1A + 10m", 1 minute → "11m") like D&D Beyond. */
export function spellTimeLabel(castingTime: unknown, ritual: boolean): string {
  const raw = typeof castingTime === 'string' ? castingTime.trim().toLowerCase() : '';
  let base = '';
  let minutes: number | null = null;
  if (raw === 'action' || raw === '1 action') base = '1A';
  else if (/^(1 )?bonus([\s_-]?action)?$/.test(raw)) base = '1BA';
  else if (/^(1 )?reaction/.test(raw)) base = '1R';
  else {
    const m = raw.match(/^(\d+)\s*(minute|min|hour|hr|h|m)s?\b/);
    if (m) {
      const n = Number(m[1]);
      if (m[2].startsWith('h')) base = `${n}h`;
      else {
        minutes = n;
        base = `${n}m`;
      }
    } else base = raw ? raw : '--';
  }
  if (!ritual) return base;
  if (minutes != null) return `${minutes + 10}m`;
  return `${base} + 10m`;
}

/** Area from the first activity's `target` ("20 ft. Cube"). */
export function spellAreaLabel(target: unknown): string {
  if (!target || typeof target !== 'object') return '';
  const t = target as { affects?: string; shape?: string; size?: number; radius?: number; length?: number };
  if (t.affects !== 'area' || !t.shape) return '';
  const size = t.size ?? t.radius ?? t.length;
  const shape = t.shape === 'radius' ? 'Sphere' : titleCase(t.shape);
  return size ? `${size} ft. ${shape}` : shape;
}

export function spellRangeLabel(range: unknown): string {
  if (typeof range === 'string') return titleCase(range);
  if (!range || typeof range !== 'object') return '--';
  const r = range as { value?: number; units?: string };
  const units = (r.units ?? '').toLowerCase();
  // Self-centred areas authored as "self (15 ft cone)": D&D Beyond prints
  // "Self/15 ft. Cone". A bare "radius" names no shape ("Self/15 ft.").
  const self = units.match(/^self\s*\(\s*(\d+(?:\.\d+)?)\s*(ft|feet|foot|mi|miles?)\.?(?:\s+([a-z-]+))?\s*\)$/);
  if (self) {
    const unit = self[2].startsWith('f') ? 'ft.' : 'mi.';
    const shape = self[3] && self[3] !== 'radius' ? ` ${titleCase(self[3])}` : '';
    return `Self/${self[1]} ${unit}${shape}`;
  }
  if (units === 'touch') return 'Touch';
  if (units === 'self') return 'Self';
  if (units === 'sight') return 'Sight';
  if (units === 'unlimited') return 'Unlimited';
  if (units === 'ft' || units === 'feet') return `${r.value ?? 0} ft.`;
  if (units === 'mi' || units === 'mile' || units === 'miles') return `${r.value ?? 0} mi.`;
  if (units) return units[0].toUpperCase() + units.slice(1);
  return r.value != null ? `${r.value} ft.` : '--';
}

/** Duration text with the concentration prefix ("Concentration, up to 1
 *  minute"), plus the compact form used in Notes ("1m"). */
export function spellDurationLabels(
  duration: unknown,
  concentration: boolean
): { full: string; short: string | null } {
  let text = '';
  if (typeof duration === 'string') text = duration.trim();
  else if (duration && typeof duration === 'object') {
    const d = duration as { value?: number; units?: string; concentration?: boolean };
    if (d.concentration) concentration = true;
    text = d.units ? `${d.value ?? 1} ${d.units}${(d.value ?? 1) === 1 ? '' : 's'}` : '';
  }
  text = text.replace(/^concentration,?\s*(up to\s*)?/i, () => {
    concentration = true;
    return '';
  });
  const lower = text.toLowerCase();
  const base = text ? text[0].toUpperCase() + text.slice(1) : '--';
  const full = concentration ? `Concentration, up to ${lower}` : base;
  if (!text || lower.startsWith('instant')) return { full, short: null };
  const m = lower.match(/^(\d+)\s*(round|minute|hour|day)s?/);
  const short = m ? `${m[1]}${{ round: 'Rnd', minute: 'm', hour: 'h', day: 'd' }[m[2] as 'round']}` : text;
  return { full, short };
}

export interface SpellRow {
  key: string;
  slug: string;
  level: number;
  name: string;
  ritual: boolean;
  /** Class name or granting item name. */
  source: string;
  /** null = not preparable from this list (cantrips, item spells). */
  prepared: boolean | null;
  saveAtk: string;
  /** Damage or healing with the caster's numbers in ("2d4+1 Healing"). */
  effect: string;
  time: string;
  range: string;
  components: string;
  duration: string;
  book: string;
  notes: string;
}

export interface SpellLevelGroup {
  /** 0–9, or -1 for spells whose content row wasn't found. */
  level: number;
  label: string;
  slots: { max: number; used: number } | null;
  rows: SpellRow[];
}

/** "1d6 Fire + 2d4"; an untyped roll shows its dice only. */
function rollsText(rolls: Array<{ formula: string; type: string }>): string {
  return rolls
    .map((r) => (r.type && r.type !== 'untyped' ? `${r.formula} ${titleCase(r.type)}` : r.formula))
    .join(' + ');
}

/** A spell's damage or healing: the character's own cast action when there
 *  is one, else the row's base dice (a known spell that isn't prepared has
 *  no action). */
function spellEffect(
  data: Record<string, unknown>,
  cast: ActionLike | undefined,
  weapon: ActionLike | undefined
): string {
  if (weapon?.damageRolls?.length) return rollsText(weapon.damageRolls);
  if (cast?.healing) return `${cast.healing} Healing`;
  if (cast?.damageRolls?.length) return rollsText(cast.damageRolls);
  if (cast) return '--';
  const act = (Array.isArray(data.activities) ? data.activities[0] : undefined) as
    | {
        heal?: { amount?: unknown };
        damage?: { parts?: Array<{ dice?: unknown; type?: unknown }> };
        attack?: { damage?: Array<{ dice?: unknown; type?: unknown }> };
      }
    | undefined;
  const amount = act?.heal?.amount;
  if (typeof amount === 'number' || (typeof amount === 'string' && /^\d/.test(amount)))
    return `${String(amount).replace(/\s*\+\s*spellMod/, ' + mod')} Healing`;
  const parts = (act?.damage?.parts ?? act?.attack?.damage ?? []).filter(
    (p) => typeof p?.dice === 'string' && typeof p?.type === 'string'
  );
  return parts.length ? rollsText(parts.map((p) => ({ formula: p.dice as string, type: p.type as string }))) : '--';
}

const ORDINAL = ['Cantrips', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** Group for spells whose content row wasn't found: their level is unknown,
 *  so they must not pass for cantrips. */
const UNRESOLVED_LEVEL = -1;

interface SpellDerived {
  stats: {
    spellSaveDC: number | null;
    spellAttackBonus: number | null;
    spellSlots: Record<number, { max: number; used: number }>;
  };
  resources: ResourceLike[];
  /** Used to read a weapon cantrip's attack (Shillelagh Using Colossus). */
  actions?: ActionLike[];
}

function spellRowFrom(
  key: string,
  slug: string,
  lookup: ContentLookup,
  derived: SpellDerived,
  opts: {
    source: string;
    prepared: boolean | null;
    chargeNote?: string;
    authorUserId?: string | null;
    /** The item's cast action, whose to-hit / DC wins (a non-caster's
     *  item cantrip has no character spell attack bonus). */
    actionId?: string;
    /** The feat's own casting ability; its action has the numbers. */
    castingAbility?: string;
  }
): SpellRow | null {
  const row = lookup({ kind: 'spell', slug, authorUserId: opts.authorUserId ?? undefined });
  const data = (row?.data ?? {}) as Record<string, unknown>;
  const level = !row ? UNRESOLVED_LEVEL : typeof data.level === 'number' ? data.level : 0;
  const ritual = data.ritual === true;
  const act = (Array.isArray(data.activities) ? data.activities[0] : undefined) as
    | { attack?: unknown; save?: { ability?: string }; target?: unknown; type?: string }
    | undefined;
  let saveAtk = '--';
  const own = derived.actions?.filter((a) => a.sourceContent.kind === 'spell' && a.sourceContent.slug === slug && !a.viaWeapon);
  const cast = opts.actionId
    ? derived.actions?.find((a) => a.id === opts.actionId)
    : opts.castingAbility
      ? own?.find((a) => a.castingAbility === opts.castingAbility)
      : undefined;
  // The weapon a cantrip turns into its own attack: listed separately while
  // the spell is off, the weapon's attack itself while it is on.
  const weapon = opts.actionId
    ? undefined
    : derived.actions?.find(
        (a) =>
          a.attackBonus != null &&
          ((a.viaWeapon && a.sourceContent.slug === slug) || a.imbuedBy?.spell.slug === slug)
      );
  if (cast?.attackBonus != null) saveAtk = fmtMod(cast.attackBonus);
  else if (cast?.saveDC) saveAtk = `${abilityAbbr(cast.saveDC.ability)} ${cast.saveDC.value}`;
  else if (act?.attack && derived.stats.spellAttackBonus != null) saveAtk = fmtMod(derived.stats.spellAttackBonus);
  else if (act?.save?.ability && derived.stats.spellSaveDC != null)
    saveAtk = `${abilityAbbr(act.save.ability)} ${derived.stats.spellSaveDC}`;
  else {
    // Weapon cantrip that becomes the weapon (Shillelagh): the imbued
    // weapon attack's to-hit, like D&D Beyond.
    if (weapon) saveAtk = fmtMod(weapon.attackBonus!);
  }
  const area = spellAreaLabel(act?.target);
  const range = spellRangeLabel(data.range);
  const letters = spellComponentLetters(data.components);
  const dur = spellDurationLabels(data.duration, data.concentration === true);
  const notes = [
    opts.chargeNote,
    dur.short ? `D: ${dur.short}` : null,
    area || null,
    letters.length ? letters.join('/') : null
  ]
    .filter(Boolean)
    .join(', ');
  return {
    key,
    slug,
    level,
    name: row?.name ?? titleCase(slug),
    ritual,
    source: opts.source,
    prepared: opts.prepared,
    saveAtk,
    effect: spellEffect(data, cast ?? own?.[0], weapon),
    time: spellTimeLabel(data.castingTime, ritual),
    range: area ? `${range}/${area}` : range,
    components: letters.join(','),
    duration: dur.full,
    book: sourceLabel(row?.source),
    notes
  };
}

/** "1 / Long Rest" for a spell a feat lets the character cast without a
 *  slot, with "(Used)" once it is spent. */
function freeCastNote(derived: SpellDerived, featSlug: string, spellSlug: string): string | undefined {
  const pool = derived.resources.find((r) => r.id === `free-cast/${featSlug}/${spellSlug}`);
  if (!pool) return undefined;
  return `${usesLabel(pool.max, pool.per)}${pool.used >= pool.max ? ' (Used)' : ''}`;
}

/** The spell list grouped Cantrips / 1st … 9th like the PDF: known
 *  spells (prep toggle, class as source) plus spells cast from items in
 *  the inventory (item name as source, charge state in Notes). Mechanical
 *  fields only. */
export function spellTable(
  doc: CharacterDocument,
  derived: SpellDerived,
  lookup: ContentLookup
): SpellLevelGroup[] {
  const casterClass =
    doc.classes.find((c) => lookup({ kind: 'class', slug: c.slug })?.data.spellcasting) ?? doc.classes[0];
  const className = casterClass ? rowName(lookup, 'class', casterClass.slug) : 'Known';
  const prepared = new Set(doc.spells.prepared);
  const rows: SpellRow[] = [];
  for (const ref of doc.spells.known) {
    const r = spellRowFrom(`known:${ref.slug}:${ref.authorUserId ?? ''}`, ref.slug, lookup, derived, {
      source: className,
      prepared: null,
      authorUserId: ref.authorUserId
    });
    if (!r) continue;
    r.prepared = r.level <= 0 ? null : prepared.has(ref.slug);
    rows.push(r);
  }
  // Feat-picked spells (Magic Initiate's two cantrips + level 1 spell),
  // with the feat as their source. The level 1+ pick is always prepared.
  const knownSlugs = new Set(doc.spells.known.map((r) => r.slug));
  for (const feat of doc.feats ?? []) {
    const spellPick = feat.choices?.spell as { spells?: unknown; ability?: unknown } | undefined;
    const picks = spellPick?.spells;
    if (!Array.isArray(picks)) continue;
    const castingAbility = typeof spellPick?.ability === 'string' ? spellPick.ability : undefined;
    const featName = rowName(lookup, 'feat', feat.slug, feat.authorUserId);
    for (const slug of picks) {
      if (typeof slug !== 'string' || knownSlugs.has(slug)) continue;
      const r = spellRowFrom(`feat:${feat.slug}:${slug}`, slug, lookup, derived, {
        source: featName,
        prepared: null,
        castingAbility,
        chargeNote: freeCastNote(derived, feat.slug, slug)
      });
      if (!r) continue;
      r.prepared = r.level <= 0 ? null : true;
      rows.push(r);
    }
  }
  // Item-granted casts (Driftglobe → Light, Daylight). Attunement items
  // only count while attuned, mirroring derive()'s attunement gate.
  const seenItems = new Set<string>();
  doc.inventory.forEach((slot) => {
    if (slot.contentKind === 'custom' || seenItems.has(slot.contentSlug)) return;
    const item = lookup({ kind: slot.contentKind, slug: slot.contentSlug, authorUserId: slot.authorUserId ?? undefined });
    if (!item) return;
    if (item.data.requiresAttunement && !slot.attuned) return;
    // Single-use consumables (spell scrolls, potions) aren't part of the
    // castable list — D&D Beyond leaves them in Equipment only.
    const itemType = String(item.data.itemType ?? item.data.category ?? '').toLowerCase();
    if (itemType === 'scroll' || itemType === 'potion') return;
    seenItems.add(slot.contentSlug);
    const acts = Array.isArray(item.data.activities) ? (item.data.activities as Array<Record<string, unknown>>) : [];
    for (const act of acts) {
      if (act.type !== 'cast-spell') continue;
      const spell = act.spell as { slug?: string } | undefined;
      if (!spell?.slug) continue;
      const uses = act.uses as { max?: unknown; per?: string } | undefined;
      let chargeNote: string | undefined;
      if (typeof uses?.max === 'number') {
        const id = `item/${slot.contentSlug}/${act.id as string}`;
        const pool = derived.resources.find((r) => r.id === id);
        const used = pool?.used ?? Math.min(uses.max, doc.resourcesSpent?.[id] ?? 0);
        chargeNote = `${uses.max} Charge${uses.max === 1 ? '' : 's'}${used >= uses.max ? ' (Used)' : used > 0 ? ` (${used} used)` : ''}`;
      }
      const r = spellRowFrom(`item:${slot.contentSlug}:${act.id as string}`, spell.slug, lookup, derived, {
        source: item.name,
        prepared: null,
        chargeNote,
        actionId: `item/${slot.contentSlug}/${act.id as string}`
      });
      if (r) rows.push(r);
    }
  });

  const groups: SpellLevelGroup[] = [];
  const unresolved = rows.filter((r) => r.level === UNRESOLVED_LEVEL);
  if (unresolved.length > 0)
    groups.push({ level: UNRESOLVED_LEVEL, label: 'Not found (missing content)', slots: null, rows: unresolved });
  for (let level = 0; level <= 9; level++) {
    const at = rows.filter((r) => r.level === level);
    const slots = level > 0 ? (derived.stats.spellSlots[level] ?? null) : null;
    if (at.length === 0 && !(slots && slots.max > 0)) continue;
    groups.push({
      level,
      label: level === 0 ? 'Cantrips (At Will)' : `${ORDINAL[level]} Level`,
      slots: slots && slots.max > 0 ? slots : null,
      rows: at
    });
  }
  return groups;
}

/** Feats the character has claimed against the feat budget: the document's
 *  `feats` plus the background's origin feat when it applies without a
 *  `feats` entry. */
export function claimedFeatCount(doc: CharacterDocument, lookup: ContentLookup): number {
  return doc.feats.length + (originFeatSlug(doc, lookup) ? 1 : 0);
}
