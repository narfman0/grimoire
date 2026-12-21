// 2024 Zealot Rage of the Gods (L14): a once-per-Long-Rest form you take
// as you start a Rage — 1 minute, ending at 0 HP or with Rage — granting
// a Fly Speed and Necrotic / Psychic / Radiant Resistance, plus the
// Revivification reaction. The row used to gate all of it on `rage`, so
// every Rage flew and resisted, with no use spent and no Revivification.

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { toggleActivation } from '../activations';
import { applyVitalsOps, vitalsLimitsFrom, vitalsOf } from '../vitals-ops';
import { loadAllPacks } from './setup/load-packs';
import * as ogila from './fixtures/orc-zealot-barbarian';
import type { CharacterDocument, ContentLookup } from '../types';

const lookup: ContentLookup = ogila.makeLookup(loadAllPacks({ srdWins: true }));

function at14(patch: Partial<CharacterDocument> = {}): CharacterDocument {
  const c = structuredClone(ogila.CHARACTER);
  c.classes = [{ ...c.classes[0], level: 14, hpRolledPerLevel: [12, ...Array(13).fill(7)] }];
  return { ...c, ...patch };
}
const resists = (c: CharacterDocument) => [...derive(c, lookup).stats.resistances].sort();

describe('Rage of the Gods (2024 Zealot 14)', () => {
  it('Rage alone gives no flight or extra resistances', () => {
    const d = derive(at14({ activations: { rage: { active: true, usesRemaining: 4 } } }), lookup);
    expect(d.stats.speeds.fly ?? 0).toBe(0);
    expect([...d.stats.resistances]).not.toContain('radiant');
  });

  it('is a 1 / Long Rest activation that needs Rage', () => {
    const calm = at14();
    const d = derive(calm, lookup);
    const rotg = d.availableActivations.find((a) => a.id === 'rage-of-the-gods')!;
    expect(rotg).toMatchObject({ usesMax: 1, refreshOn: 'long-rest', requiresActivation: 'rage', cost: 'free' });
    expect(toggleActivation(calm, d.availableActivations, 'rage-of-the-gods', true).outcome).toBe('blocked');
    expect(() =>
      applyVitalsOps(vitalsOf(calm as unknown as Record<string, unknown>), vitalsLimitsFrom(calm, d), [
        { op: 'activate', id: 'rage-of-the-gods', on: true, spendUse: true }
      ])
    ).toThrow(/needs Rage/);
  });

  it('while on: fly speed equal to walk speed and necrotic / psychic / radiant resistance', () => {
    const both = at14({
      activations: { rage: { active: true, usesRemaining: 4 }, 'rage-of-the-gods': { active: true, usesRemaining: 0 } }
    });
    const d = derive(both, lookup);
    expect(d.stats.speeds.fly).toBe(d.stats.speeds.walk);
    expect(resists(both)).toEqual(
      expect.arrayContaining(['bludgeoning', 'necrotic', 'piercing', 'psychic', 'radiant', 'slashing'])
    );
    const rev = d.triggers.find((t) => t.id === 'revivification')!;
    expect(rev).toMatchObject({ cost: 'reaction', on: ['creature.reduce-to-zero'] });
    expect(rev.grants).toMatchObject({ type: 'set-hp', value: 14 });
  });

  it('ends with Rage, on the sheet and through the vitals op', () => {
    const both = at14({
      activations: { rage: { active: true, usesRemaining: 4 }, 'rage-of-the-gods': { active: true, usesRemaining: 0 } }
    });
    const d = derive(both, lookup);
    const off = toggleActivation(both, d.availableActivations, 'rage', false);
    expect(off.cancelledIds).toEqual(['rage-of-the-gods']);
    expect(off.character.activations!['rage-of-the-gods'].active).toBe(false);
    const op = applyVitalsOps(vitalsOf(both as unknown as Record<string, unknown>), vitalsLimitsFrom(both, d), [
      { op: 'activate', id: 'rage', on: false }
    ]);
    expect(op.state.activations['rage-of-the-gods']?.active ?? false).toBe(false);
  });
});
