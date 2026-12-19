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
import { slugify } from '$lib/rules/slug';
import type {
  ActionCost,
  CharacterDocument,
  ContentLookup,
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
  advantage?: boolean;
  disadvantage?: boolean;
}

/** Passive score for a skill: 10 + bonus, ±5 for (dis)advantage. */
export function passiveScore(skill: SkillLike | undefined): number {
  if (!skill) return 10;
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
export function carryingCapacity(str: number, size: string | null | undefined) {
  const m = sizeMultiplier(size);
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
  return PER_LABEL[per] ?? titleCase(per);
}

/** "5 / Long Rest" */
export function usesLabel(max: number, per: string | null | undefined): string {
  return `${max} / ${perLabel(per)}`;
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

  for (const a of derived.actions) {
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
    const uses = act.usesMax != null ? usesLabel(act.usesMax, act.refreshOn) : null;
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

/** Weapon Attacks & Cantrips: equipped weapons and natural weapons
 *  (attack actions sourced from items / features / species), plus cantrip
 *  attacks and save cantrips with their scaled dice. */
export function weaponAttackRows(
  derived: { actions: ActionLike[] },
  lookup: ContentLookup | null
): AttackRow[] {
  const rows: AttackRow[] = [];
  for (const a of derived.actions) {
    const kind = a.sourceContent.kind;
    const row = lookup?.({ kind, slug: a.sourceContent.slug });
    const data = (row?.data ?? {}) as Record<string, unknown>;
    const damage = (a.damageRolls ?? []).map((r) => `${r.formula} ${titleCase(r.type)}`).join(' + ');
    if (kind === 'spell') {
      const level = typeof data.level === 'number' ? data.level : null;
      if (level !== 0) continue;
      if (a.attackBonus == null && !a.saveDC) continue;
      if (!damage) continue;
      rows.push({
        id: a.id,
        name: row?.name ?? stripCast(a.name),
        hit: a.attackBonus != null ? fmtMod(a.attackBonus) : `${abilityAbbr(a.saveDC!.ability)} ${a.saveDC!.value}`,
        damage,
        notes: componentsShort(data.components)
      });
      continue;
    }
    if (a.attackBonus == null) continue;
    if (a.type !== 'attack' && a.type !== 'weapon-attack') continue;
    const notes: string[] = [];
    if (kind === 'item') {
      const wt = typeof data.weaponType === 'string' ? data.weaponType : '';
      if (wt) notes.push(titleCase(wt.split('-')[0]));
      for (const p of Array.isArray(data.properties) ? data.properties : []) {
        if (typeof p === 'string') notes.push(titleCase(p));
      }
      if (typeof data.mastery === 'string' && data.mastery) notes.push(titleCase(data.mastery));
    }
    rows.push({
      id: a.id,
      name: kind === 'item' ? (row?.name ?? stripCast(a.name)) : stripCast(a.name),
      hit: fmtMod(a.attackBonus),
      damage,
      notes: notes.join(', ')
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
  'fizbans-treasury-of-dragons': 'FToD'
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

  sections.push({
    key: 'feats',
    title: 'Feats',
    entries: doc.feats.map((f) => {
      const row = lookup({ kind: 'feat', slug: f.slug, authorUserId: f.authorUserId ?? undefined });
      return {
        key: `feat:${f.slug}:${f.authorUserId ?? ''}`,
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
