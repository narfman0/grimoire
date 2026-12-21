// The planner's Resolve rolled only an action's first damage part, so
// Elven Scorn lost its 2d6 piercing and every rider (Brutal Strike, Divine
// Fury), and Reckless Attack's Advantage never reached the attack roll —
// derive() dropped `attack.advantage` on the floor. Actions now carry
// `advantage` (Brutal Strike forgoes it), the attack roll uses it, damage
// rolls every part, and the attacks table marks ADV.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { d20OptionsForAttack, rollActionDamage } from '$lib/dice/from-derived';
import { weaponAttackRows } from '$lib/components/sheet/sheet-model';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument } from '../types';

const lookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));
const raging = (toggles: Record<string, boolean>): CharacterDocument => ({
  ...ogila.CHARACTER,
  activations: { rage: { active: true, usesRemaining: 4 } },
  modifierToggles: toggles
});
const scorn = (c: CharacterDocument) => derive(c, lookup).actions.find((a) => a.sourceContent.slug === 'elven-scorn')!;

describe('planner attack and damage rolls', () => {
  it('Reckless Attack gives Strength attacks Advantage; Brutal Strike forgoes it', () => {
    expect(scorn(ogila.CHARACTER).advantage).toBeUndefined();
    const reckless = scorn(raging({ 'reckless-attack-toggle': true }));
    expect(reckless.advantage).toBe(true);
    expect(d20OptionsForAttack(reckless)).toMatchObject({ advantage: true });
    const brutal = scorn(raging({ 'reckless-attack-toggle': true, 'brutal-strike': true }));
    expect(brutal.advantage).toBeUndefined();
    expect(d20OptionsForAttack(brutal).advantage).toBeUndefined();
  });

  it('rolls every damage part', () => {
    const a = scorn(raging({ 'reckless-attack-toggle': true, 'brutal-strike': true }));
    expect(a.damageRolls!.map((r) => r.formula)).toEqual(['1d10+13', '2d6', '1d10', '1d6+6']);
    const max = () => 0.9999; // every die shows its top face
    const r = rollActionDamage(a, {}, max)!;
    // 23 slashing + 12 piercing + 10 Brutal Strike + 12 radiant
    expect(r.total).toBe(57);
    expect(r.detail).toContain('piercing');
    expect(r.detail).toContain('radiant');
  });

  it('marks ADV on the attacks table', () => {
    const c = raging({ 'reckless-attack-toggle': true });
    const d = derive(c, lookup);
    const rows = weaponAttackRows(d, lookup);
    expect(rows.find((r) => r.id.includes('elven-scorn'))?.advantage).toBe(true);
    // The raiment's Ray of Frost isn't a Strength attack.
    expect(rows.find((r) => r.name === 'Ray of Frost')?.advantage).toBeUndefined();
  });
});
