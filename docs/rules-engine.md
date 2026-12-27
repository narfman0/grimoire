# rules engine

`derive(character, contentLookup) → Derived` — a pure function that turns a character document plus the relevant content rows into a fully-resolved sheet.

Source: `src/lib/rules/derive.ts`. Runs identically on the server and in the browser (same module imported both places). Tests: `src/lib/rules/__tests__/`.

## Contract

**Input:** a `CharacterDocument` (the mutable character state) and a `ContentLookup` (a pre-resolved map of every content row the character references). The engine never does I/O — the caller fetches content and passes it in.

**Output:** a `Derived` object containing:
- `stats` — composed ability scores, saves, skills, AC, HP max, speeds, proficiency bonus, initiative, passive perception, spell DC/attack bonus, spell slots
- `actions` — fully-resolved usable actions (attacks, spells, utilities) with attack bonus, damage rolls, range, cost, and applied modifier tags
- `triggers` — declarative trigger registrations (what becomes available when an event fires); the engine lists them, it does not fire them
- `resources` — per-rest expendables (ki, channel divinity, bardic inspiration, etc.) with used/max counts
- `validations` — soft warnings (multiclass prereqs, attunement over limit, prepared spells over cap); never block saves

Type shapes are in `src/lib/rules/types.ts`.

## Phases

1. **Resolve active content** — walk every `ContentRef` on the character (species, background, classes, feats, inventory items, prepared spells, conditions). Determine which are currently applicable (equipped, level-gated, condition-gated, etc.).
2. **Compose stat block** — apply `stat-modifier` entries in priority order (ADD / MULTIPLY / OVERRIDE / UPGRADE / DOWNGRADE / CUSTOM) per target path. Stats are frozen after this phase.
2.5. **Cross-row upgrades** — apply `upgrade.<rowSlug>.<path>` modifiers into a copy-on-write clone of the target row's `data`, so phases 3+ read the upgraded declaration (see [Cross-row upgrades](#cross-row-upgrades)).
3. **Assemble activities** — for each applicable content piece, build concrete `Action` objects with resolved numeric fields (attack bonus, damage formula, save DC, range).
4. **Apply action modifiers** — match `action-modifier` predicates against each action's context; apply effects and tag the action for UI display.
5. **Register triggers** — collect `trigger` declarations into `TriggerDeclaration` objects. No events are fired here.
6. **Validate** — emit soft `ValidationIssue` entries for constraint violations.

## Determinism

`derive` is a pure function — no DB calls, no clock reads, no random draws. Given identical inputs, output is byte-identical. This makes it testable from JSON fixtures, memoizable on the client, and reproducible across server and browser.

## Multiclass

Total character level drives proficiency bonus and ASIs. Spell slots use the standard multiclass caster formula (full / half / third caster weights). Hit dice are tracked per class. The multiclass slot helpers (`slotsFor`, `fullCasterSlots`, `halfCasterSlots`, `thirdCasterSlots`, `pactCasterSlots`, `artificerCasterSlots`) live in `src/lib/rules/derive.ts`.

## Item activity model

### Charge pools

An equipped item with `data.charges` emits one shared resource, id `item/<slug>/charges`, name `<Item Name> Charges`. Three authoring shapes are accepted (normalized by `normalizeItemCharges` in `derive.ts`):

```jsonc
"charges": { "max": 7, "recharge": { "amount": "1d6+1", "per": "dawn" } }  // engine-native
"charges": { "max": 3, "per": "day" }                                       // legacy display — day/dawn → dawn
"charges": 6, "recharge": "dawn"                                            // 5etools flat + sibling recharge
```

`max` accepts any `evaluateValue` shape. `recharge.per` is `'dawn' | 'long-rest' | 'short-rest' | 'week'`; `recharge: "never"` (or a flat shape with no recharge sibling) never refills on rest. `recharge.amount` ("1d6+1") is stored and displayed, but v1 resets the pool to max at the cadence — partial recharge rolls are a follow-up.

An activity that declares `chargeCost: N` debits the pool: its Action carries `spendsResource: 'item/<slug>/charges'` and `resourceCost: N`. Variable-cost items author sibling activities with different chargeCosts. An activity with its own `uses` block keeps its independent per-activity counter and never attaches to the pool.

Rest cadence is shared across all reset sites via `src/lib/rules/rest.ts`: a long rest resets `per` ∈ {`long-rest`, `short-rest`, `day`, `dawn`}; a short rest resets only `short-rest`; `never` is never reset.

`per: 'week'` (night-caller, cauldron of rebirth; the 5etools sibling string `"7 days"` normalizes to it) is deliberately **not** reset by any rest — a rest never spans a week, and the sheet has no calendar. The player restores a weekly pool manually via the resource counter when the in-fiction week has passed. Activity-level `uses: { per: 'week' }` behaves identically.

### Fixed attack bonus

When an activity's `attack.bonus` is a literal number, the Action uses it verbatim — no ability mod, no proficiency, and no ability mod folded into the damage formula (Ring of the Ram: `{"bonus": 7, "damage": [{"dice": "2d10", "type": "force"}]}` → +7 to hit, 2d10 flat). `attack.ability` may be absent in this shape; `attackAbility` stays unset, so weapon crit riders don't attach. When `attack.bonus` is absent the derived ability + proficiency path is unchanged.

### cast-spell overrides

`spellOverrides: { saveDC?, attackBonus? }` on a `cast-spell` activity applies after the referenced spell's activity is inlined — the literal replaces the character-derived DC / attack bonus ("this item casts Fireball, save DC 15"). Only the cast-spell path honors it; plain `save` activities already express a literal DC via `save.dc.value`.

### Attunement gating

Item refs carry their inventory slot's equipped/attuned state, and `appliesWhen.requires` gates item-sourced modifiers, triggers, activities, activations, and charge pools:

- `"equipped"` — baseline (only equipped items produce refs at all)
- `"equipped:attuned"` — additionally requires the slot to be attuned
- `"equipped:offHand"` — v1: treated as plain equipped (no hand model yet)

An item row with `requiresAttunement: true` whose slot is not attuned is inert wholesale unless an individual entry declares `requires: "equipped"` explicitly (a property that works while merely holding the item). An unattuned attunement weapon still falls back to the synthesized mundane weapon attack when the row carries a `damage` string.

### Activity types

`realizeActivity` treats unrecognized `type` strings as `utility`; phase 6 emits an `unknown-activity-type` soft warning for anything outside {`attack`, `save`, `damage`, `heal`, `cast`, `cast-spell`, `utility`, `summon`, `maneuver-rider`}. Absent `type` intentionally defaults to utility without warning.

### Summon activities

A `type: 'summon'` activity (any content kind; items are the usual driver) declares the creatures it brings out:

```jsonc
{
  "id": "blow-horn", "name": "Blow the Horn", "type": "summon",
  "cost": "action", "chargeCost": 2,          // or "uses": { "max": 1, "per": "day" }
  "summon": {
    "creatures": [
      { "slug": "goblin", "count": 3 },        // count: number | evaluateValue string; default 1
      { "slug": "orc", "name": "Warband Leader" }
    ],
    "choice": false,                            // true → player picks ONE entry; false/absent → all together
    "duration": { "value": 1, "units": "hour" } // display-only, ActivationDuration shape
  }
}
```

Resolution: the Action carries `summons: { creatures: [{ slug, count, name?, resolvedName? }], choice, duration? }`. `count` is `evaluateValue`-resolved (magic strings like `proficiencyBonus` work); `resolvedName` is the monster row's name when the `ContentLookup` resolves `{kind: 'monster', slug}`. The sheet's Companions panel renders a Summon button per action (per creature when `choice` is true) that appends `CompanionState` entries to `character.companions` — HP snapshotted from the monster row's `hp.max`/`hp.average` when available, a 0-HP shell the DM edits otherwise — debiting the activity's charge pool or `uses` resource in the same write. Cost integration, attunement gating, and the `uses`-vs-`chargeCost` exclusivity all compose exactly like other activity types.

#### Open CR budgets

The 2014 conjure family names a *budget*, not a list — "creatures of CR ≤ N, of type T, totalling N creatures", picked at cast time. `summon.budget` carries that constraint instead of (or beside) `creatures[]`:

```jsonc
"summon": {
  "budget": {
    "creatureTypes": ["beast"],
    "options": [                                  // player picks ONE line
      { "crMax": 2, "count": 1 },
      { "crMax": 1, "count": 2 },
      { "crMax": "1/2", "count": 4 },             // evaluateValue: "1/2" → 0.5
      { "crMax": "1/4", "count": 8 }
    ],
    "bySlotLevel": {                              // replaces `options` at that slot
      "5": [{ "crMax": 2, "count": 2 }, { "crMax": 1, "count": 4 }],
      "7": [{ "crMax": 2, "count": 3 }]
    },
    "dmChoice": false,                            // true → the DM picks the stat block
    "note": "The summoned creatures are hostile."
  },
  "choice": true
}
```

A single-line budget may be authored flat (`"budget": { "crMax": 4, "creatureType": "celestial" }`); derive() normalizes it to a one-entry `options` array. Every number is `evaluateValue`-resolved, so fractional CRs (`"1/4"`) and tokens (`"proficiencyBonus"`) both work. `sizeMax` and `totalCr` are available per line. A budget with no lines at all is legal when the constraint is the type alone (planar ally names no CR).

Slot scaling composes through `applyUpcast(action, slot)`: the highest `bySlotLevel` entry ≤ the cast slot replaces `options` and the table is stripped, so re-applying is a no-op. This works whether or not the action also carries `upcastScaling` — the table states what the source states (Conjure Animals doubles its counts at L5, Conjure Celestial raises CR to 5 at L9) rather than making the engine infer an arithmetic rule.

Display contract: derive() surfaces the constraint and picks nothing. The `ContentLookup` resolves one row at a time and cannot enumerate the corpus, so candidate creatures are the UI's (or the DM's) to filter. A budget-only summon defaults `choice` to true.

Warning semantics: an unresolvable creature slug emits a `summon-missing-content` soft warning. This is deliberately **not** an `unknown-*` code — the packs QC gate hard-fails T3 rows on `unknown-*`, and a summon may legitimately reference a monster shipped in another pack or in operator homebrew that a partial lookup can't see. The action still realizes either way.

### Polymorph activities

`polymorphForm` is *character* state — it names the statblock the PC currently inhabits. A pack row can't write it, because Polymorph, Shapechange, Animal Shapes and Giant Insect all name a **constraint**, not a form. A `type: 'polymorph'` activity declares that constraint plus the two rules that differ per spell:

```jsonc
{
  "id": "cast", "name": "Polymorph", "type": "polymorph", "cost": "action",
  "form": {
    "target": "creature",                        // 'self' (Shapechange) | 'creature' — default 'self'
    "crMax": 6,                                   // evaluateValue; absent → uncapped
    "creatureTypes": ["beast"],                   // or singular "creatureType"
    "sizeMax": "large",
    "count": 1,                                   // Animal Shapes transforms several
    "hpSource": "form",                           // 'form' (default) | 'base' (Shapechange keeps your HP)
    "saveSource": "form",                         // 'form' (default) | 'base' (retains your mental scores)
    "duration": { "value": 1, "units": "hour" },
    "note": "The form can't have a flying speed."
  }
}
```

It realizes onto `Action.polymorph`. `hpSource` / `saveSource` are exactly the two decisions `PolymorphFormState` records (`currentHp`/`maxHp` and `formSaveSource`), so the sheet writes the picked slug plus these into `character.polymorphForm` and derive() reads it straight back as `Derived.activeForm` — no new form machinery, just the missing pack-side half. Form-scoped riders keep riding [`appliesToForm`](#form-scoped-modifiers-appliestoform).

Selection stays with the player/DM: derive() cannot enumerate candidate statblocks. What it *does* check is the recorded form against the declaration — when `character.polymorphForm.sourceContent` names a row whose polymorph Action carries a `crMax` / `creatureTypes` / `sizeMax`, and the monster row resolves, a violating form emits the `polymorph-form-over-budget` soft warning (severity `warning`, deliberately **not** an `unknown-*` code — this is character state, not pack authoring). Full statblock *substitution* remains the [known scope limit](#known-scope-limits); the declaration is a display + state contract.

### Item choice slots

An item row can declare per-inventory-slot player picks via `data.choices` — the pick lives on the `InventorySlot` (`slot.choices`), not the content row, so two copies of a Spell Scroll hold different spells. v1 engine-read slots:

```jsonc
"choices": {
  "spell":      { "label": "Inscribed spell", "maxLevel": 3, "allowedLevels": [1, 2, 3], "allowedClasses": ["wizard"], "allowedSchools": ["evocation"] },
  "baseWeapon": { "label": "Base sword", "allowedCategories": ["sword"] }
}
// slot.choices.spell      = "fireball"    (a spell slug)
// slot.choices.baseWeapon = "longsword"   (any corpus weapon row — NOT necessarily in inventory)
```

The allow-list fields are declaration metadata for the picker UI; the engine records the pick without validating it (same posture as feature choices). Any other slot name is a generic pass-through — declared, surfaced, and stored, but not interpreted.

Item slots also drive the **same proficiency-pick synthesis feature rows use** (living gloves' attunement-time skill/tool proficiency + expertise pick). Declare the slot in the item's `data.choices` and record the pick on the inventory slot in the feature-choice pick shape:

```jsonc
"choices": {
  "skillProficiency": { "allowedSkills": ["acrobatics", "sleight-of-hand"] },
  "expertise":        { "allowedSkills": "proficient" }
}
// slot.choices.skillProficiency = { "skill": "sleight-of-hand" }
// slot.choices.expertise        = { "skill": "sleight-of-hand" }
```

All six pick kinds work (`asi`, `skillProficiency`, `expertise`, `savingThrow`, `language`, `toolProficiency`), including the `elseAlready` conditional-routing path, as do `modifierFromChoice` menus. Attunement gates the **effect**, not the pick: an unattuned attunement item synthesizes nothing, while `pendingItemChoices` still surfaces the slot so the player can record the pick before attuning.

A `cast-spell` activity references a pick parametrically: `spell: { "fromChoice": "spell" }` resolves the picked slug at realize time and composes with `spellOverrides` and `chargeCost` exactly like a literal ref. With no pick recorded, the action still realizes as a stub carrying `Action.needsChoice: '<slot name>'` (no inlined attack/save/damage, **no warning**).

`Derived.pendingItemChoices` is the manifest: one entry per (inventory slot, choice slot) pair on every equipped item with a `data.choices` declaration — `{ slotIndex, itemSlug, itemName, choice, declaration, picked? }`. `slotIndex` is the position in `character.inventory` where the sheet writes the pick back; `picked` is absent when unresolved. Entries surface regardless of attunement (recording a pick is setup, not effect); unequipped items surface nothing.

### Base-weapon binding

`data.baseWeaponFromChoice: true` (implies a `baseWeapon` choice slot) marks a generic-variant weapon — a Flame Tongue "any sword" whose bound longsword IS a longsword. With a pick recorded, the item's attack is synthesized FROM the base weapon's row:

- The base row's authored `type: 'attack'` activity (SRD weapons author full activities) is renamed onto the item and realized against **merged data** — the base's fields overlaid with the item's own (item fields win). Bases without activities fall back to flat-damage synthesis (`damage` string).
- Damage, damage type, weapon properties, and proficiency all flow from the base (`weaponType: martial-melee` makes the bound item a martial weapon), including finesse best-of ability selection.
- The item's own stat-modifiers apply to the synthesized attack: the `attack.bonus` / `damage.bonus` reroute predicates on `weapon.slug = <item slug>`, and the synthesized action's `sourceContent.slug` IS the item's slug, so the predicate matches. Phase-4 predicate matching also consults the merged data (recorded per action id), so `weapon.kind` sees the base's weaponType.
- An explicit `activities[]` on the item wins over synthesis (no double actions). Without a pick, the item contributes no attack action and `pendingItemChoices` surfaces the gap — no warning.

### Spell storage

`data.spellStorage: { "maxLevels": 5 }` (Ring of Spell Storing) turns the inventory slot into a spell container. Slot state: `slot.stored: [{ slug, level, dc?, attackBonus?, label? }]`. For an equipped, attunement-satisfying item, derive() emits one cast Action per stored entry:

- The spell row's primary activity is inlined (like `cast-spell`), then upcast to the stored `level`; `upcastScaling` is stripped from the emitted Action — the cast level is fixed by the storer, the planner must not re-scale it.
- The storer's `dc` / `attackBonus` override the wearer's derived numbers when recorded; absent, the wearer's own values stand.
- `Action.description` carries a validation-free summary: `Cast at level N from <Item> (<label>).`
- Capacity is enforced only as a soft warning: `spell-storage-over-capacity` (severity `warning`, deliberately **not** an `unknown-*` code) when Σ stored levels > `maxLevels`. The cast actions still realize.

Unresolvable stored slugs are skipped silently — a character-state gap, not a pack-authoring error.

### Versatile grip

A melee weapon row with the `versatile` property and `versatileDamage` gets a second line on its attack, `Action.versatile`: the two-handed die, run through the same action modifiers. A modifier that needs the other hand free of the weapon declares `"grip": "one-handed"` (Dueling) and is left off that line.

### Weapon cantrips as activations

`data.weaponCantrip` (Shillelagh) lists the imbued attack as its own "\<Spell\> Using \<Weapon\>" action. When it names one of the row's activations (`"activation": "shillelagh-active"`), switching that on moves the die and ability onto the chosen weapon's own attack instead (`Action.imbuedBy`) and drops the separate line. `damageTypeOptions` lists damage types the wielder may deal instead. The activation's `variantsFromWeapons.weapons` limits the weapons offered, by slug or base weapon.

### Showing an item's description

The sheet doesn't render row prose. A campaign's own item can opt in with `"showDescription": true`; never set it on a book's row.

### Creature-type wards

An activation may declare `ward: { creatureTypes: string[], radiusFt?, barrier? }` (scrolls of protection, icon of ravenloft, condensed order). It mirrors verbatim onto `AvailableActivation.ward` and the activation panel renders a compact "Wards vs fiends (5 ft radius) — DM adjudicates" line while the toggle is available. Pure display contract: the engine validates nothing (any creature-type slug is legal, homebrew included) and the runtime enforces nothing — the DM adjudicates what the ward blocks. `barrier: true` marks a physical can't-cross barrier vs a mere-hindrance ward. A malformed block (missing/empty `creatureTypes`) is dropped silently.

### Teleport shape

An activity may declare `teleport: { distanceFt?, mode? }` (boots of the winding path; shard solitaire's Rift Step). `mode` is `'line-of-sight' | 'unrestricted'`; `distanceFt` absent reads as unlimited/scene-scoped. Passes through onto `Action.teleport` and renders as a "teleport: 15 ft (line of sight)" line — positioning stays DM-adjudicated (the engine has no position model).

### Hit-dice action costs

`ActionCost` accepts `{ "hitDice": N }` (crown of the wrath bringer, delver's claws). `costLabel` renders it as "N Hit Dice"; it maps to no action-economy slot. Display-only — there is no auto-spend path for action costs, so the player debits Hit Dice manually via the sheet's per-class hit-dice row (`character.hitDiceSpent`).

## Class-resource spends and alternative costs

`ClassResourceDecl` declares the pools (Focus, Sorcery Points, Bardic Inspiration, Superiority, Psionic Energy, Channel Divinity, Wild Shape, Rage) and `Derived.classResources` resolves them. **Spending** them used to reach the engine from exactly two places — a `ManeuverDecl` and an item charge pool — so a feature that spent a pool from an activity, a trigger, or an activation had nowhere to say so and the debit stayed manual.

Any activity, trigger, or activation may now declare the spend directly; it mirrors onto the derived declaration:

```jsonc
// activity → Action.spendsResource / Action.resourceCost
{ "id": "touch", "name": "Touch of the Long Death", "type": "save", "cost": "action",
  "spendsResource": "focus", "resourceCost": 3 }

// trigger → TriggerDeclaration.spendsResource / .resourceCost
{ "kind": "trigger", "id": "drunkards-luck", "on": ["attack.declare"],
  "spendsResource": "focus", "resourceCost": 2 }

// activation → AvailableActivation.spendsResource / .resourceCost
{ "id": "bastion-of-law", "condition": "bastion-of-law", "cost": "action",
  "spendsResource": "sorcery-points", "resourceCost": 5 }
```

`resourceCost` defaults to 1. On an **item** activity the charge pool wins: an activity with `chargeCost` keeps `spendsResource: 'item/<slug>/charges'` and its own `spendsResource` is ignored (one debit per use).

The pack-side annotations that predate the field are read as aliases of the pool the class rows already declare, so already-authored rows light up without an edit:

| annotation | pool |
| --- | --- |
| `spendsSorceryPoints` | `sorcery-points` |
| `spendsBardicInspiration` | `bardic-inspiration` |
| `spendsKi` / `spendsFocusPoints` | `focus` (there is deliberately no separate `ki` pool) |
| `spendsWildShape` | `wild-shape` |
| `spendsSuperiorityDice` | `superiority` |
| `spendsPsionicEnergy` | `psionic-energy` |
| `spendsChannelDivinity` | `channel-divinity` |
| `spendsRage` | `rage` |

The annotation's value is the amount (`true` reads as 1). An explicit `spendsResource` always wins over an alias.

### Alternative costs

"Expend a spell slot of 1st level or higher to summon it again", "while you have no uses available, spend 2 Focus Points to use it again", "spend 5 Sorcery Points to use it again" — a second way to pay for a use that sits *beside* the declaration's own `uses` pool. Authored as `alternativeCosts` (singular `alternativeCost` also accepted) on an activity or an activation; mirrors onto `Action.alternativeCosts` / `AvailableActivation.alternativeCosts`.

```jsonc
"alternativeCosts": [
  { "kind": "spell-slot", "minLevel": 3 },                       // minLevel defaults to 1
  { "kind": "class-resource", "resource": "focus", "amount": 2 },
  { "kind": "hit-dice", "amount": 1 }
]
```

Display contract: the engine debits nothing automatically — the planner offers the alternative and the player spends the pool. Malformed entries are dropped silently (no warning; an empty result simply means "no alternative path").

## Trigger grants

`TriggerDeclaration.grants` is a discriminated union (`TriggerGrant` in `types.ts`). Beyond the runtime-contract shapes (`force-reroll`, `damage.reduce`, `convert-hit-to-miss`, …), three canonical **on-hit rider** shapes exist as structured display contracts — the runtime stays DM-adjudicated; the planner/sheet renders the fields instead of parsing prose:

```jsonc
{ "type": "damage.rider",    "amount": "2d6", "damageType": "fire", "save": { "ability": "dex", "dc": 15, "half": true } }
{ "type": "condition.rider", "condition": "poisoned", "save": { "ability": "con", "dc": 15 }, "duration": { "value": 1, "units": "minute" } }
{ "type": "hp.max-reduce",   "amount": "3d6" }   // sword of life-stealing / wounding patterns
```

Five more display-contract shapes cover the long-tail d20/save/death patterns — same posture (structured render, DM adjudicates):

```jsonc
{ "type": "d20.replace", "value": 10 }              // clockwork amulet — forgo the roll, take 10
{ "type": "save.convert-fail-to-success" }           // ring of evasion / mind-sharpener; usually on save.fail
{ "type": "reroll.grant", "die": "d20" }             // luck / fragment-of-possibility; pool via limit / spendsResource
{ "type": "contingency.revive", "hp": 1 }            // ring of temporal salvation / amulet of duplicity on-death contingency
{ "type": "spell.absorb", "maxLevels": 50 }          // rod of absorption capture reaction
```

`spell.absorb` is display-only — no runtime absorption exists. An item that also casts from the absorbed pool models that side via `data.spellStorage`; downstream riders can listen on the `spell.absorbed` trigger event. `contingency.revive`'s `hp` accepts a flat number or dice formula (absent → 1 HP).

### Trigger events

`KNOWN_TRIGGER_EVENTS` (`types.ts`) is the validated event vocabulary — an unlisted name still registers but emits an `unknown-trigger-event` soft warning. Adding one requires a C.8 fixture in `src/lib/rules/__tests__/fixtures/extras/` plus a row in `NEW_EVENT_FIXTURES` (AGENTS.md). Three landed with engine batch 6:

| event | POV | rides |
| --- | --- | --- |
| `save.success` | self | reactions that only exist because you *made* the save (Tasha's Vigilant Rebuke) |
| `ally.damage.taken` | the damaged ally is `self`; reactors scope `{ ally: true }` | Protective Bond, Spirit Shield, Aura of the Guardian, Dampen Elements |
| `resource.spent.bardic-inspiration` | the creature spending the die | Mote of Potential, Unfailing Inspiration, Combat Inspiration |

`ally.damage.taken` is the ally-POV counterpart of the self-only `damage.taken`, and `buildTriggerEventsFromLog` raises it from the same log row with the same role assignment — so an ally-scoped predicate is what selects the reactors.

`resource.spent.<pool-id>` is a **family**: one literal event name per class-resource id, so typos stay catchable at the modifier level. Only the Bardic Inspiration member exists today; add a sibling when another pool grows riders. The id matches the `ClassResourceDecl` id the runtime debits.

Item-sourced triggers respect the attunement gates (§ Attunement gating): a `requiresAttunement` item registers no triggers until attuned, and a per-entry `appliesWhen.requires: "equipped:attuned"` gates a single trigger on any item. Unknown grant `type` strings still pass through untyped (forward-compat).

## Spell-parameter modifiers

A large family of features changes neither a stat nor an action — it changes a *parameter of a spell the character casts*. "You can cast it without Verbal components." "Its range increases by 60 feet." "Its damage becomes Psychic." "You may cast it using Sorcery Points instead of a slot." "You may cast it only as a ritual." Metamagic is the whole family at once, one option per parameter.

The authoring shape is a fourth modifier `kind`, so it inherits the existing collection walk, the `appliesWhen` gates (condition + circumstance) and the item attunement gates:

```jsonc
{ "kind": "spell-modifier",
  "id": "subtle-spell",
  "name": "Subtle Spell",
  "description": "Cast without Somatic or Verbal components.",
  "appliesTo": { "predicates": [{ "spell.school": "illusion" }] },   // optional — absent = every spell
  "cost": { "resource": "sorcery-points", "amount": 1 },              // optional
  "optional": true,                                                   // defaults to (cost != null)
  "effects": [ { "target": "spell.components.waive", "value": ["v", "s"] } ] }
```

`appliesTo` reuses the action-modifier predicate DSL against the spell context — `spell.slug`, `spell.school`, `spell.level`, `spell.class`. `cost.amount` accepts a token string (Twinned Spell's "points equal to the spell's level") that the planner resolves at cast time.

Everything eligible lands on **`Derived.spellModifiers`**. What happens next depends on `optional`:

- **always-on** (`optional: false` — the default when there's no `cost`): derive() folds the computable targets straight into every matching spell Action.
- **optional** (Metamagic, Split Enchantment's free-but-chosen extra target): derive() changes nothing and instead records the modifier's id on each matching `Action.availableSpellModifiers`. Applying it is a per-cast player decision the engine must not make for them.

**Parameter vocabulary** (`src/lib/rules/spell-modifiers.ts`):

| target | value | Action slot |
| --- | --- | --- |
| `spell.components.waive` | `'v' \| 's' \| 'm' \| 'all'` or an array (`'verbal'` etc. also accepted) | `componentsWaived` |
| `spell.range` | numeric feet, ADD / MULTIPLY / OVERRIDE | `range.value` (only when `units` is `ft`) |
| `spell.range.touch-becomes` | numeric feet | rewrites a `touch` range to `ft` |
| `spell.castingTime` | `'action' \| 'bonus' \| 'reaction'` | `cost` |
| `spell.damageType` | damage-type string | every entry in `damageRolls` |
| `spell.targets` | numeric, ADD | `targetCount` |
| `spell.ritual-only` | `true` | `ritualOnly` |
| `spell.duration.multiply` | numeric | *(manifest only)* |
| `spell.save.disadvantage` | `true` | *(manifest only)* |
| `spell.save.waive` | count of auto-succeeding targets | *(manifest only)* |
| `spell.damage.reroll` | count of rerollable dice | *(manifest only)* |
| `spell.cast-without-slot` | `true` (pair with `cost`) | *(manifest only)* |

The manifest-only targets have no Action field to write into and stay display contracts — same posture as trigger grants. An unrecognized target still rides the manifest (forward-compat) and emits a `spell-parameter-unrecognized` soft warning, deliberately outside the `unknown-*` family.

Spell rows carry `range` at row level and most activities don't repeat it, so `realizeActivity` now back-fills a spell activity's `range` from its own row (the `cast-spell` path already did) — otherwise a range modifier would have nothing to write into.

## Random-effect tables

A slice of the corpus is pure "roll and see": Deck of Many Things, deck of illusions, bag of beans, wand of wonder, robe of useful items, the d100 Wild Magic Surge, Tasha's Experimental Elixir, the Book of Many Things card decks. An activity **or** a trigger may declare a `randomTable`; derive() coerces it and hands the resolved declaration to the UI on `Action.randomTable` / `TriggerDeclaration.randomTable`.

**derive() never rolls.** It is pure and repeatable — there is no RNG in the pipeline and `Math.random()` is banned. The table is a declaration; the DM rolls a physical d100 or the UI picks a row.

```jsonc
{
  "id": "wonder", "name": "Wand of Wonder", "type": "utility", "cost": "action", "chargeCost": 1,
  "randomTable": {
    "die": "1d100",                    // NdS or dS; 4d4 reads as 4..16
    "label": "Wand of Wonder",
    "rollTwiceChoose": true,           // Controlled Chaos / Controlled Surge / Mystical Connection
    "entries": [
      { "range": [1, 5],  "label": "Slow", "effect": { "kind": "cast-spell", "slug": "slow" } },
      { "range": 6,       "label": "Faerie Fire", "description": "…" },
      { "range": [7, 8],  "label": "Stunning gust",
        "effect": { "kind": "condition", "condition": "stunned",
                    "save": { "ability": "con", "dc": 15 },
                    "duration": { "value": 1, "units": "round" } } },
      { "range": [9, 10], "label": "Fireball",
        "effect": { "kind": "damage", "parts": [{ "formula": "8d6", "type": "fire" }],
                    "save": { "ability": "dex", "dc": 15, "half": true } } },
      { "range": [11, 12], "label": "Rhinoceros",
        "effect": { "kind": "summon", "creatures": [{ "slug": "rhinoceros", "count": 1 }] } },
      { "range": [13, 100], "label": "Nothing happens", "effect": { "kind": "display" } }
    ]
  }
}
```

`range` is a scalar (`6`) or an inclusive pair (`[1, 5]`); entries are sorted by `min` at coercion time. `label` defaults to the range when omitted.

`effect` is optional and discriminated by `kind` — reuse the shapes the engine already understands, or leave it off (equivalently, `{"kind": "display"}`) when the outcome is prose-level:

| kind | fields |
| --- | --- |
| `damage` | `parts: [{ formula \| dice, type }]`, `save?: { ability, dc, half? }` |
| `condition` | `condition`, `save?`, `duration?` (`ActivationDuration`) |
| `summon` | `creatures: [{ slug, count?, name? }]` |
| `grants` | `tempHp?`, `removeConditions?`, `restoreSpellSlots?` — the `ActionGrants` vocabulary |
| `cast-spell` | `slug`, `level?` |
| `display` | *(none)* — the label/description is the whole outcome |

Effect values are **verbatim display contracts** — no `evaluateValue`, same posture as trigger grants. A malformed entry or effect is dropped silently rather than throwing; a table with no `die` or no usable entries produces no `randomTable` at all.

Phase 6 soft-validates coverage: every face of the declared die should land on exactly one entry. Three codes fire, all warnings and all deliberately **outside** the `unknown-*` family (the packs QC gate hard-fails T3 rows on those, and a table with a deliberate hole — "on any other result, nothing happens" left implicit — is legal authoring):

`random-table-die-unparsed` · `random-table-entry-out-of-range` · `random-table-range-overlap` · `random-table-range-gap`

## Modifier-side capability targets

Boolean targets take `value: true`; anything else is ignored. All feed `derive()` phase 2 and land on `Derived.stats`.

### Modifier `value` shapes

`StatModifierSchema.value` (`src/lib/server/content/schemas.ts`) accepts **number | string | boolean | object**. The object branch is `.passthrough()` — zod records the keys, the engine decides which ones a given target reads. That covers every `evaluateValue` object shape (`{perClass, table}`, `{perTotalLevel, table}`, `{perConditionStack, perLevel}`, `{sum: [...]}`, `{perAbilityMod, dieSize}`, `{perClassLevel, multiplier}`) plus literal object targets like `ac.formula`'s `{ base, ability | abilities }`.

The schema backs `/api/homebrew/*` and the packs QC gate for every kind whose `data` it validates — **feat** and **item**. It was scalar-only until engine batch 6, which is why an unarmored-AC feat (XGtE Dragon Hide, PHB-2014 Medium Armor Master) had nowhere to put its formula. Arrays are still rejected; no target reads one.

### Circumstance gates (`appliesWhen.circumstances`)

`appliesWhen.condition` gates a modifier on a condition slug (including the slugs activations inject). What it can't say is "while you're below half your hit points", "while you're wielding a two-handed weapon", "while you have no allies within 10 feet". The first two derive() can compute from character state; the third it cannot, and pretending otherwise silently over-applies.

So the vocabulary is split **explicitly in two**, and the split is visible in the output:

| kind | who decides | behavior |
| --- | --- | --- |
| **computed** | derive() | the modifier fires exactly when the circumstance holds |
| **adjudicated** | the player | the modifier surfaces as a toggle that defaults **off** and applies once switched on |

```jsonc
{ "kind": "stat-modifier", "target": "skill.advantage.stealth", "value": true,
  "appliesWhen": { "circumstances": ["armor.light-or-none", "no-allies-within-10ft"] } }

"appliesWhen": { "circumstance": "hp.below-half" }   // singular form also accepted
```

Every entry in the list must hold — computed ones against the character's state, adjudicated ones against the player's toggle. Combining the two is fine and common: an adjudicated toggle switched on still won't fire the modifier while a computed member is false.

**Computed vocabulary** (`src/lib/rules/circumstances.ts`):

| namespace | members |
| --- | --- |
| `hp` | `hp.below-half` · `hp.at-or-below-half` · `hp.bloodied` (alias) · `hp.above-half` · `hp.full` |
| `wielding` | `wielding.two-handed` · `wielding.versatile` · `wielding.finesse` · `wielding.melee-weapon` · `wielding.ranged-weapon` · `wielding.shield` · `wielding.no-shield` |
| `armor` | `armor.none` · `armor.light` · `armor.medium` · `armor.heavy` · `armor.light-or-none` |

`wielding.*` reads the union of `properties` / `weaponType` across equipped weapon rows; `armor.*` reads the same `EquippedInventory` the AC formula and the activation auto-cancel walk use.

**Adjudicated** is everything else — `no-allies-within-10ft`, `disguised`, `hidden-from-the-target`, `opportunity-attack`, `moved-half-speed-or-less`, `target-is-your-hunters-mark-target`. The namespace is deliberately open: a pack names whatever its prose names, with no engine change and no warning. The resulting entry on `Derived.toggles` carries `adjudicated: true` and the `circumstances` list, so the sheet can label the switch "only while disguised" instead of showing a bare checkbox.

A slug **inside** a computed namespace that names no member (`hp.half` for `hp.below-half`) is a typo, not an adjudication — burying a broken gate behind a toggle nobody knows to flip is worse than saying so. It emits a `circumstance-unrecognized` soft warning, mints no toggle, and is ignored as a gate. Deliberately not an `unknown-*` code (the packs QC gate hard-fails T3 rows on those).

**Where it applies.** Every modifier-application site shares one gate (`modifierIsEligible` in `derive.ts`): stat-modifiers in phase 2, the resistance/immunity walk, `speed.all`, action-modifiers in phase 4, trigger registration in phase 5, overlay HP pools, and outbound-effect declarations.

Historically only the *numeric* channel (`applyTarget`) consulted that gate. Every flag/set collector — save & skill proficiency, save advantage, skill/check advantage, `check.bonus`, bonus dice, d20 floors, senses, languages/tools/armor/weapon proficiencies, curated traits, the boolean `tag.*` targets, overlay pools and trigger registration — read `allMods` raw, so an authored `appliesWhen` (or a `defaultEnabled: false` toggle) was **silently ignored** and the grant applied unconditionally. Three of them (save proficiency, skill proficiency, languages/tools) additionally re-walked each row's raw `data.modifiers`, which bypassed the item attunement gate too. Phase 2 now snapshots one `eligibleMods` list right after the HP maximum is composed and every collector reads it.

**Scope limit.** The `hp.*` members are populated right after phase 2(b) composes the HP maximum, so a circumstance gate on `ability.*` or `hp.max` itself would be circular and simply never fires. `wielding.*` / `armor.*` depend on nothing phase 2 composes and work on every target.

### Cross-row upgrades

A large slice of the 5e class chassis is features whose whole job is to raise an **earlier** feature's numbers — "your Sneak Attack dice increase", "Extra Attack lets you attack three times", "your Martial Arts die becomes a d8", "Warding Flare now refreshes on a Short Rest", "Invoke Duplicity creates four duplicates". Re-declaring the earlier row on the later one double-counts any shared pool, so three modifier-target families exist instead. All three are ordinary `stat-modifier` entries — same modes, same `appliesWhen` / toggle gating, same `evaluateValue` on `value`.

| target | shape | effect |
| --- | --- | --- |
| `upgrade.<rowSlug>.<dotted.path>` | any | writes into another **active** row's `data` at that path |
| `class-resource.<id>.max` | numeric | bumps a resolved class-resource pool by its id |
| `class-resource.<id>.dieSize` | die string | bumps a pool's die (`d6` → `d8`) |
| `extra-attacks` | numeric | rides the `data.extraAttacks` total → `Action.attackCount` = 1 + total |

```jsonc
// "Warding Flare now recharges on a Short Rest"
{ "kind": "stat-modifier", "target": "upgrade.warding-flare.activities.warding-flare.uses.per",
  "mode": "OVERRIDE", "value": "short-rest" }

// "Your Archer / Chalice die becomes 2d8"
{ "kind": "stat-modifier", "target": "upgrade.starry-form.activities.archer.damage.parts.0.dice",
  "mode": "UPGRADE", "value": "2d8" }

// "You can attack three times" / "one more Channel Divinity" / "your BI die is a d8"
{ "kind": "stat-modifier", "target": "extra-attacks",                        "mode": "OVERRIDE", "value": 2 }
{ "kind": "stat-modifier", "target": "class-resource.channel-divinity.max",  "mode": "ADD",      "value": 1 }
{ "kind": "stat-modifier", "target": "class-resource.bardic-inspiration.dieSize", "mode": "UPGRADE", "value": "d8" }
```

**Path grammar.** Segments split on `.` and walk `row.data`. On an **object** a segment is a key; on an **array** it is either a numeric index *or* the `id` of an element — so `activities.warding-flare.uses.per` beats `activities.0.uses.per` and survives reordering. The first segment after `upgrade.` is the target row's slug; every active row with that slug is upgraded (kind is not part of the address).

**Value semantics** (`applyUpgradeValue` in `src/lib/rules/cross-row-upgrades.ts`):

- number + number → the standard numeric modes (ADD / MULTIPLY / UPGRADE / DOWNGRADE / OVERRIDE).
- die string + die string → OVERRIDE replaces; UPGRADE keeps the **higher-average** die (`1d8` 4.5 < `2d8` 9, `d6` < `d8`), DOWNGRADE the lower. `1d8+2` deliberately doesn't parse as a die — use OVERRIDE there.
- anything else (strings, absent fields) → OVERRIDE writes, every other mode is a no-op.

**Ordering.** All upgrades to the same (row, path) chain in **priority ascending** order, defaulting to `mode × 10` per `modes.ts` — so an OVERRIDE (50) always lands after an ADD (20) no matter which row declared it. Ties keep the order derive() collected the modifiers in, which is its deterministic active-content walk (species → subspecies → background → classes → subclasses → feats → items → spells → conditions → features). Authoring order within one row is preserved. `priority` on the modifier overrides all of it.

**When it runs.** Phase 2.5 — after the stat block is composed (so `wisMod` / `barbarianLevel` tokens resolve) and before phase 3. The write goes into a **copy-on-write clone** of the row's `data`; the shared/cached `ContentRow` is never mutated, so `derive()` stays repeatable. Everything phase 3+ reads sees the upgraded declaration with no per-consumer plumbing: activities, `uses` blocks, class resources, triggers, maneuvers, outbound effects, summons.

**Scope limit.** Phase 2 has already run, so `upgrade.<slug>.modifiers…` does **not** retroactively change the stat block. Stat numbers stack through their own targets — that's what ADD is for. This channel is for *declarations*.

A modifier that names an inactive row, or a path that doesn't resolve, emits a soft `cross-row-upgrade-unresolved` warning (deliberately **not** an `unknown-*` code — the packs QC gate hard-fails those, and a legitimately level-gated target row is simply not active yet).

### Form-scoped modifiers (`appliesToForm`)

Two flags decide how a base row's modifier interacts with a polymorph form:

| flag | base sheet | form snapshot |
| --- | --- | --- |
| *(none)* | applies | ignored |
| `persistsInForm: true` | applies | surfaced on `ActiveForm.persistentModifiers` for the runtime to overlay |
| `appliesToForm: true` | **never applies** | folded into `ActiveForm.statblock` + surfaced on `ActiveForm.formModifiers` |

`appliesToForm` is the Wild Shape rider channel — Circle of the Moon's in-form AC floor, Primal Strike making beast-form attacks count as magical, Improved Circle Forms' WIS-mod-to-CON-saves-while-transformed. Authoring those unflagged would leak them onto the druid's human-shape sheet, which is why the catalog listed the whole family as blocked. derive() pulls flagged modifiers out of the base modifier set *before* phase 2, so they are invisible to every base-stat consumer.

```jsonc
{ "kind": "stat-modifier", "target": "ac",      "mode": "UPGRADE", "value": 13,       "appliesToForm": true }
{ "kind": "stat-modifier", "target": "save.con", "mode": "ADD",    "value": "wisMod", "appliesToForm": true }
{ "kind": "stat-modifier", "target": "trait.attacks-count-as-magical", "value": true, "appliesToForm": true }
```

Targets with a `MonsterDerived` slot are applied to the snapshot by `applyFormModifiers` (`src/lib/rules/form-modifiers.ts`), reusing the PC stat-block vocabulary:

`ac` · `hp.max` · `proficiencyBonus` · `speed.<key>` · `sense.<key>` · `save.<ability>` · `skill.<slug>` · `resistance|immunity|vulnerability.<type>` (boolean) · `trait.<slug>` (boolean, lands as a named form trait)

Standard modes and `evaluateValue` apply, priority-ascending like everywhere else — the PC's own `ctx` is used, so `wisMod` means the *druid's* Wisdom, not the bear's. Every flagged modifier — including riders with no statblock slot, like a form-attack damage-type substitution — also rides `formModifiers` verbatim for the encounter runtime. `formModifiers` is `[]` when nothing is flagged; the shared/cached monster row is never mutated.

### Mount-scoped modifiers (`appliesToMount`)

Horseshoes of speed raise the **mount's** walking speed by 30 ft, not the rider's. Authoring that unflagged puts +30 ft on the character, which is why the whole horseshoes / saddle family sat blocked. `appliesToMount: true` is the third member of the `persistsInForm` / `appliesToForm` family:

```jsonc
{ "kind": "stat-modifier", "name": "Horseshoes of Speed",
  "target": "speed.walk", "mode": "ADD", "value": 30, "appliesToMount": true }
{ "kind": "stat-modifier", "target": "trait.no-fall-damage", "value": true, "appliesToMount": true }
```

derive() pulls flagged modifiers out of the base modifier set *before* phase 2 — exactly like `appliesToForm` — so no base-stat consumer ever sees them, and lists them on **`Derived.mountEffects`** as `{ sourceContent, name, modifier }`. Targets reuse the PC stat-block vocabulary; the DM applies them to the mount.

`CompanionState.isMount: true` designates which companion is the mount; it mirrors onto `DerivedCompanion.isMount`. There is no position model, so "mounted" is a player-declared state and nothing is written across creatures automatically — this is a display contract, deliberately.

**Not covered**: piloted vehicles (apparatus of Kwalish, spelljamming helms, the wheel of wind and water). Those want a vehicle entity with its own AC/HP/crew stations and lever actions, which is a different model from "a companion that carries you"; they stay cataloged.

### Feat spell picks

A feat's `choices.spell` takes the item spell-choice limits (`allowedLevels`, `allowedClasses`, …) and `"freeCast": { "per": "long-rest", "uses": 1 }`, which gives each picked spell of level 1+ its own free-cast pool. The character's pick records the feat's casting ability as `choices.spell.ability`; those spells use it for DC, attack and healing instead of the class's.

### Optional features

`CharacterDocument.optionalFeatures` lists `feature` refs a table hands a character that no class, species or feat grants (Circle Magic Casting). They load like any other feature and get their own section under Features & Traits.

### Skill / ability-check advantage

| target | effect |
| --- | --- |
| `skill.advantage.<slug>` / `skill.disadvantage.<slug>` | flags that skill's `SkillCell.advantage` / `.disadvantage` |
| `skill.advantage.all` / `skill.disadvantage.all` | flags every skill |
| `check.advantage.<ab>` / `check.disadvantage.<ab>` | flags every skill of that ability AND records `stats.abilityCheckAdvantage[<ab>]` (`'advantage' \| 'disadvantage' \| 'both'`) for raw checks |
| `check.bonus.<ab>` (numeric) | adds to every skill of that ability. Initiative deliberately stays separate — it has its own `initiative` target |
| `check.bonusDice.<ab>` (die string, e.g. `'1d4'`) | appends to `SkillCell.bonusDice` on every skill of that ability AND records `stats.abilityCheckBonusDice[<ab>]` for raw checks (strixhaven primers, guidance-style items) |
| `skill.bonusDice.<slug>` (die string) | appends to that one skill's `bonusDice` |

Bonus dice never fold into the numeric `bonus` — the skills panel shows a `+1d4` chip and the roll-time consumer adds the die. Skill-scoped dice sort before the governing ability's dice in the cell.

### d20 floors

"Treat a d20 roll of N or lower as N" — Reliable Talent, Circle of the Stars' Dragon, Tasha's Silver Tongue, XGtE's Ear for Deceit.

| target | value | effect |
| --- | --- | --- |
| `check.d20Floor` | numeric | floors every ability check: `SkillCell.d20Floor` on every skill **and** `stats.checkD20Floor` for raw checks |
| `skill.d20Floor.<slug>` | numeric | floors one skill's `SkillCell.d20Floor` |
| `save.d20Floor` | numeric | `stats.saveD20Floor` |

Semantics are implicitly **UPGRADE**: the highest floor wins, a declared `mode` is not read, and a skill's cell takes `max(skill floor, check floor)`. Values run through `evaluateValue` (so `proficiencyBonus` works) and are floored to an integer; non-numeric and non-positive values are ignored. Absent when no floor applies, exactly like `bonusDice`.

Same display + roll-time contract as bonus dice — the numeric `bonus` and passive Perception are untouched. The skills panel renders a `min 10` chip beside the adv/dis and `+1d4` chips; `saveD20Floor` renders once beside the Saves heading.

Both flags can be true at once; derive reports both and the roll-time consumer cancels them. **Passive Perception** applies RAW: advantage on the check → +5, disadvantage → −5, both → ±0.

### Forced check failure

`skill.autoFail.<slug>` and `check.autoFail.<ability>` (boolean) mark a check as failing automatically, whatever the roll — crown of the forest's Intelligence (Investigation) checks to see through illusions. They land on `SkillCell.autoFail` (absent when false) and, for the ability-scoped target, also on `stats.abilityCheckAutoFail` for raw checks.

Deliberately **not** modeled as disadvantage: RAW says the check fails, and disadvantage would be a different rule. RAW usually scopes forced failure by check *purpose*, for which there is no predicate, so these are normally gated behind an adjudicated circumstance (see [Circumstance gates](#circumstance-gates-applieswhencircumstances)) rather than declared unconditionally.

### Option menus: multi-pick + per-option uses

`data.choices.modifierFromChoice` is the "pick one of these distinct modifier sets" slot (Aspect of the Wilds, Kobold Legacy, Transmuter's Stone). Two extensions make it carry the Rune Knight shape — 2–5 known runes, each with a passive rider **and** its own 1/short-rest invocation:

```jsonc
"choices": {
  "modifierFromChoice": {
    "label": "Runes Known",
    // number, token, or a perClass table — milestone growth is authorable
    "picks": { "perClass": "fighter", "table": [0,0,2,2,2,2,3,3,3,4, …] },
    "options": [
      { "id": "cloud-rune", "label": "Cloud Rune",
        "modifiers": [ … ],
        "uses": { "max": 1, "per": "short-rest" } },
      { "id": "hill-rune", "label": "Hill Rune", "modifiers": [ … ] }   // passive only
    ]
  }
}
```

Pick storage accepts both shapes; `option` and `options` union together:

```jsonc
"modifierFromChoice": { "option": "cloud-rune" }                    // single
"modifierFromChoice": { "options": ["cloud-rune", "fire-rune"] }    // multi
```

- **Every** picked option's `modifiers[]` are synthesized as if declared on the row directly, in **declaration order** (not pick order) so the generated modifier ids are stable. Picks matching no option id drop silently.
- An option's `uses: { max, per }` becomes an independent `Resource` with id `<kind>/<slug>/choice/<optionId>`, named from the option's `name` / `label`. `max` takes any `evaluateValue` shape. Options without `uses` contribute no pool. Each pool tracks separately through `character.resourcesSpent`.
- `picks` is resolved through `evaluateValue`, so `PendingFeatureChoice.unresolved` flips only once the player has chosen that many options. It is a picker-UI cap, not an enforcement gate — derive() synthesizes whatever was picked.
- The sheet's feature-choices panel renders a `<select>` for single-pick menus and a capped checkbox list for multi-pick ones.

#### Option payloads beyond modifiers

Not every menu option is a modifier set. Hunter's Prey's Horde Breaker is an **extra weapon attack**; Power of the Wilds' Ram is an **on-hit prone rider** and its Lion an **enemy-side aura**; Defensive Tactics' options are **incoming-attack riders**. A modifiers-only menu synthesized nothing for those picks, which is why the audit deliberately held those rows at T2. An option may therefore also declare `activities[]`, `triggers[]` and `outboundEffects[]`:

```jsonc
{ "id": "horde-breaker", "label": "Horde Breaker",
  "activities": [{ "id": "extra-attack", "name": "Horde Breaker", "type": "attack", "cost": "free", … }] },
{ "id": "lion", "label": "Lion",
  "outboundEffects": [{ "rangeFt": 5, "targets": "enemy", "modifiers": [ … ] }] },
{ "id": "ram", "label": "Ram",
  "triggers": [{ "on": ["attack.hit"], "grants": { "type": "condition.rider", "condition": "prone", … } }] }
```

Picked options' entries are merged into the row's own declarations (copy-on-write on the `ActiveContent` data view — never onto the shared `ContentRow`) with their ids rewritten to `choice/<optionId>/<authored id or index>`. From that point every consumer treats them as row-declared: activities realize into Actions (id `<kind>/<slug>/choice/<optionId>/<id>`) and get per-activity `uses` pools, triggers register and get `limit` pools, auras join the outbound manifest. Unpicked options contribute nothing. The namespace is also what a cross-row `upgrade.<slug>.activities.<id>…` path must address.

Two engine limits still bound what an option can *do*, and they are the same limits a row-declared payload hits: there is no advantage-on-attack-rolls modifier target (so the Wolf option's ally broadcast still has nothing to place inside its aura), and `OutboundEffect.modifiers` carries stat-modifiers only.

### Dice maximization and doubling

"Maximize the damage dice", "maximize the healing", "double the dice against objects" — the family beside `damage.die.min`, `damage.reroll-and-keep-higher` and `crit.extra-die`. All are **action-modifier effect targets** taking `value: true`, and all land as booleans on the Action for the roll-time consumer to honor:

| effect target | Action field |
| --- | --- |
| `damage.maximize` | `damageMaximized` |
| `damage.maximize.vs-objects` | `damageMaximizedVsObjects` |
| `damage.double-dice` | `damageDiceDoubled` |
| `damage.double-dice.vs-objects` | `damageDiceDoubledVsObjects` |
| `heal.maximize` | `healMaximized` |

Scope comes from the ordinary `appliesTo.predicates` block — Consuming Fervor's "a Fire or Thunder damage roll" is `{ "damage.type": ["fire", "thunder"] }`, Overchannel's "a spell you cast" is `{ "attack.classification": "spell" }` plus the activation-condition gate. The `.vs-objects` siblings exist because the engine has no object-target model, so a sword of sharpness can't express its scope as a predicate.

Two trigger-grant shapes cover the reaction-timed cases (same display-contract posture as the other grants):

```jsonc
{ "type": "damage.maximize" }                                        // Consuming Fervor
{ "type": "damage.double", "save": { "ability": "con", "dc": 17 } }  // Death Strike
```

`hitDice.maximize` (boolean stat-modifier) → `stats.hitDiceMaximized`: Hit Dice spent on a rest deal their maximum instead of being rolled (periapt of wound closure).

### Size, reach, and action-economy structure

Four targets and one activity field cover the tractable half of the initiative / action-economy catalog. All are declarations: the engine has no turn-insertion primitive, no generic-action catalog, and no action pipeline, so these are display + planner contracts the DM and the sheet act on.

| target | value | lands on |
| --- | --- | --- |
| `size` | `'tiny' … 'gargantuan'` | `stats.size` |
| `reach.melee` | numeric feet | `stats.meleeReachFt` (base 5) |
| `action-cost.<slug>` | `'action' \| 'bonus' \| 'reaction' \| 'free'` | `stats.actionCostOverrides[slug]` |
| `action-economy.extra-reaction` | numeric or `true` | `stats.extraReactionsPerRound` (summed) |
| `action-economy.extra-turn` | `{ round?, initiativeOffset? }` or `true` | one `stats.extraTurns[]` entry |

`stats.size` starts from the species row's `data.size` (default `medium`). A size isn't arithmetic, so the modes work on the tiny→gargantuan ladder: **UPGRADE** (the default) takes the larger, DOWNGRADE the smaller, OVERRIDE writes; ADD / MULTIPLY are no-ops and an unrecognized size string is ignored.

`action-cost.<slug>` names a **generic** action — `hide`, `dash`, `disengage`, `dodge`, `search`, `study`, `help`, `shove`, `grapple`, `utilize`, `influence`, `magic`. It's how "you can take the Hide action as a Bonus Action" (Nature's Mantle), Study/Search-as-a-Bonus-Action (Keen Mind, Observant) and Dash-as-a-Bonus-Action-while-raging (Eagle, gated with `appliesWhen.condition`) are expressed. Retargeting the cost of a *specific declared* activity is a different job — that's the `upgrade.<rowSlug>.activities.<id>.cost` cross-row channel.

`extraTurns[]` entries carry the source row, name, and the optional `round` / `initiativeOffset` (Thief's Reflexes: round 1 at initiative − 10). Nothing inserts the turn — the DM does.

An activity may declare `replacesAttacks: N` → `Action.replacesAttacks`: "replace one of your attacks with a cantrip cast" (War Magic), two attacks for a level 1–2 spell (Improved War Magic), Flurry of Healing and Harm's strike substitution.

### Curated trait flags

`trait.<slug>` (boolean) appends the slug to `stats.traits` (sorted, deduped). Any slug is allowed — no validation gate. Canonical slugs:

`water-breathing`, `x-ray-vision`, `surprise-immune`, `disease-immune`, `mind-shielding`, `no-fall-damage`, `ignore-difficult-terrain`, `attacks-count-as-magical`, `auto-stabilize`, `magic-detection-immune`

The sheet renders traits as chips beside senses; the encounter runtime interprets slugs it knows.

### Incoming-crit immunity

`tag.incoming-crit-immune` (boolean) → `stats.incomingCritImmune` — critical hits against the wearer become normal hits (adamantine armor). Consumed by the DM resolve flow: a 'crit' outcome against an immune PC target is downgraded to 'hit' via `downgradeCritForTarget` (`src/lib/realtime/resolve.ts`) — the log reads 'hit', `attack.crit` reactions don't fire, and the form shows a drop-the-extra-dice note. The flag also renders on the encounter stats disclosure beside resistances. Monster statblocks have no crit-immune field, so only PC targets participate.

### Death-save advantage

`deathsave.advantage` (boolean) → `stats.deathSaveAdvantage`. The sheet/runtime chooses how to surface it on death-save rolls.

### Armor property consumers

Equipped armor rows (category `armor`, non-shield) now have engine consumers for two pack-data fields:

- `stealthDisadvantage: true` → `stats.skills.stealth.disadvantage` via the skill advantage channel. Waived by an active `armor.ignore-stealth-disadvantage` (boolean) modifier.
- numeric `strRequired` > the character's STR **score** → every speed −10 ft (RAW), applied after all other speed math, floored at 0. Waived by `armor.ignore-str-requirement`.

Mithral-style items author the ignore targets on themselves; a mithral row can also simply omit the base flags — both shapes work.

### Condition-removal grants

Activities may declare `grants.removeConditions` (Lesser Restoration shape); `realizeActivity` passes it onto `Action.grants.removeConditions`:

```jsonc
"grants": {
  "removeConditions": [
    "poisoned",                              // remove entirely
    { "condition": "exhaustion", "stacks": 2 } // decrement conditionStacks by 2; remove at 0
  ]
}
```

`stacks` is numeric-only (no evaluateValue formulas).

`grants.restoreSpellSlots: { level, count? }` (spell-refueling ring): `level` is the maximum restorable slot level, `count` defaults to 1, both numeric-only.

`grants.stabilizeTarget: true` (Spare the Dying, a healer's-kit stabilize action, Circle of Mortality's bonus-action cantrip): the activity stabilizes a creature it touches. This is the action-grant sibling of the self-only passive `trait.auto-stabilize` — the flag is *outbound*, so `applyActionUse` never touches the caster's draft; it surfaces "stabilize the target (0 HP, no longer making death saves)" on `manual` and the sheet renders a "stabilizes the target" line.

Action grants are **applied at use time** by `applyActionUse` (`src/lib/rules/apply-grants.ts`): one draft-mutating call debits the action's `spendsResource` pool by `resourceCost` and folds the grants into the document — numeric temp HP with take-the-max (no stacking, RAW), condition removal / stack decrement, and slot restoration with pick-best semantics (each restore un-spends the highest-level spent slot ≤ `level`, `count` times, clamped at 0). Dice-formula temp HP (`'1d4+4'`) is surfaced as a manual follow-up — the engine has no RNG. The sheet wires this in two places, each a single `patchDocument` write with toast feedback: the Use button on grant-carrying action rows (grant-carrying spell casts surface in the Actions section for this purpose; the spell-slot spend itself stays manual) and the encounter-planner resolve flow. The DM-side encounter resolve does **not** auto-apply grants to PC documents — the player's sheet is the apply surface.

### Attunement cap and item requirements

| target | value | lands on |
| --- | --- | --- |
| `attunement.max` | numeric (any mode) | `stats.attunementMax` (base 3) |
| `attunement.ignore-requirements` | `true` | `stats.attunementIgnoresRequirements` |

The `attunement-over-limit` soft warning fires against `stats.attunementMax`, not a constant, so Artificer's Magic Item Adept / Savant / Master (4 / 5 / 6) and the 2024 Thief's Use Magic Device (4) raise the number the sheet complains at. Author them as `{ "target": "attunement.max", "mode": "UPGRADE", "value": 5 }` — UPGRADE composes correctly when a character carries two such features.

`attunement.ignore-requirements` (Magic Item Savant, the 2014 Thief's Use Magic Device) is a display + adjudication flag: the engine gates attunement on the count alone, so nothing is unblocked mechanically — the flag is what the sheet renders and the DM reads. Infusion-slot counts (Armor Modifications) are a **different** model and are not this target.

### Prepared-spell cap

The full-caster prepared limit (ability mod + class level) is composed through the `prepared-spells.max` target before phase 6 emits `prepared-spells-over-limit`, so "+1 wizard spell prepared" (grimoire infinitus) is expressible as `{ "target": "prepared-spells.max", "mode": "ADD", "value": 1 }`. The floor stays 1. The cap is a validation input only — the engine never truncates a prepared list.

### Tool-check riders

The ability-check dice channels key on an ability (`check.bonusDice.<ab>`) or a skill (`skill.bonusDice.<slug>`); neither reaches "an ability check made using Thieves' Tools", which is the tool half of the dragonmark 1d4 riders. Three targets do:

| target | value | lands on |
| --- | --- | --- |
| `tool.bonusDice.<slug>` | die string (`'1d4'`) | `stats.toolChecks[slug].bonusDice[]` |
| `tool.advantage.<slug>` | `true` | `stats.toolChecks[slug].advantage` |
| `tool.disadvantage.<slug>` | `true` | `stats.toolChecks[slug].disadvantage` |

`<slug>` is a tool slug from the same vocabulary as `proficiency.tool.<slug>`; no validation gate. Only tools named by one of these targets get a `toolChecks` cell — proficiency itself lives on `stats.tools`. There is deliberately **no** numeric bonus: a tool has no fixed governing ability (a Herbalism Kit check can be INT or WIS), so folding a number in would be guessing which modifier it stacks on. Roll-time contract, exactly like `skill.bonusDice`.

### Downtime cost declarations

The 2014 wizard Savant features halve the gold **and** time to copy their school's spells into the spellbook; the Crafter feat discounts purchases; Quicksmithing prices later masteries. `data.downtime` on any active row declares that:

```jsonc
"downtime": [
  {
    "activity": "copy-spell",       // free-form slug; canonical: copy-spell, scribe-scroll,
    "goldMultiplier": 0.5,          //   craft-item, craft-magic-item, buy-item, research, train
    "timeMultiplier": 0.5,
    "scope": "Abjuration spells"    // free text — there is no downtime-scope predicate
  }
]
```

A single object is accepted in place of the array. `goldDelta` (flat, applied after the multiplier), `name` and `description` are the remaining fields; an entry with no `activity` is dropped. Item rows honour the usual `appliesWhen.requires` attunement gate. Entries land on `Derived.downtimeEffects` (absent when nothing is declared) with source attribution.

This is a **declaration, not a simulation**: the engine has no downtime economy, no spellbook-copying ledger and no calendar. The sheet renders the line beside the feature and the table does the arithmetic.

### Source-qualified save advantage from items

A `save.advantage.*` stat-modifier with a `sourcePredicate` (see `src/lib/rules/damage-source.ts`) works identically on items as on feats/features — the entry lands on `stats.savesAdvantageSourceQualified` with item attribution, and the attunement gate (`appliesWhen.requires: "equipped:attuned"`) keeps unattuned entries out. Mantle of Spell Resistance is `save.advantage.all` + `sourcePredicate: { "kind": "spell" }`.

## API schema parity

Every `CharacterDocument` field must appear in the Zod `CharacterDocument` schema in `src/lib/server/api/schemas.ts` — Zod strips unknown keys, and the character PATCH/PUT handlers persist the parsed body, so a missing schema entry silently deletes the field on every client round-trip. 2026-07: `companions`, `polymorphForm`, and `deathSaves` were missing and got stripped this way; the round-trip regression test in `src/routes/api/characters/[id]/__tests__/server.test.ts` now covers all three (add new optional fields to that test when extending the document).

## Dumping derived sheets (`pnpm derive:dump`)

To compare what the engine computes against D&D Beyond (or before and after a rules or content change), dump characters from a database to a flat JSON summary:

```bash
pnpm derive:dump --db <sqlite> [--ids a,b] [--docs extra.json] --out file.json [--no-seed]
```

- `--db` is never opened, so it can be a copy of prod. The script copies the main file to a temp dir (ignoring `-wal`/`-shm`, so anything not yet checkpointed is not in the dump), migrates the copy, seeds the checkout's SRD pack into it as a deploy's boot does (`--no-seed` skips that), reads only the copy and deletes it. Keep dumps of real characters out of git.
- `--ids`: the characters to dump; the default is every character with a document.
- `--docs`: a JSON array of `{ document, ownerUserId?, ownerUsername?, campaignCode?, campaignId? }`. A document whose `id` matches a character replaces its stored document (owner and campaign default to the character's); otherwise it is a character that does not exist yet, owned by the user and in the campaign named. Documents pass through the `CharacterDocument` Zod schema first, as a PATCH would. Their ids are always dumped.
- Content resolves as the sheet resolves it: the owner's content plus the pack grants of the campaign given, else the character's first linked campaign.

The output is keyed by character id (sorted). Each entry is `src/lib/server/derive-dump/shape.ts`'s `DumpEntry` (name, level, classes, AC, max HP, initiative, proficiency bonus, speeds, abilities, save and skill totals, passives, the sheet's Weapon Attacks & Cantrips rows, spellcasting, slot maxima, resource pools, feature names, `warnings` from `validations`), or `{ name, error }` when the character cannot be derived. Derived has a single spellcasting block (from the first caster class) and no separate Pact Magic slots, so a warlock's pact slots are in `spellSlots`.

The script loads the TypeScript server modules through Vite's SSR loader; the pnpm script runs `svelte-kit sync` first for the tsconfig Vite reads.

## Known scope limits

- **Polymorph / Wild Shape**: full statblock *replacement* is not modeled; tracked as a known gap. Rider mechanics on top of a form are covered — see [Form-scoped modifiers](#form-scoped-modifiers-appliestoform).
- **Cover, lighting, terrain**: accepted as ad-hoc per-attack context at the UI layer; not stored in the engine.
- **Reaction timing windows**: triggers are declared; players adjudicate timing with the DM.
- **Auto-resolving trigger chains**: the engine surfaces pending triggers; players decide whether to invoke.

## Related

- [content-model.md](./content-model.md) — the modifier DSL the engine reads.
- [data-model.md](./data-model.md) — database schema.
