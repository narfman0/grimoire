// Owner decision: 2024 characters regain all spent Hit Dice on a Long
// Rest; 2014 characters keep half the total (at least one). The edition
// comes from the background — 2024 backgrounds carry `abilityChoices`
// (see edition.ts).

import { describe, it, expect } from 'vitest';
import { derive } from '../derive';
import { longRestHitDiceRecovery, rulesEdition } from '../edition';
import { loadAllPacks } from './setup/load-packs';
import { PARTY } from '$lib/fixtures/party';
import type { ContentLookup } from '../types';

const PACKS = loadAllPacks({ srdWins: true });
const lookup: ContentLookup = (ref) => PACKS.get(`${ref.kind}/${ref.slug}`);

describe('rules edition and Long Rest Hit Dice', () => {
  it('party fixtures: Ogila (Wildspacer v2) and Dratheous (recorded rulesEdition) play 2024', () => {
    const editions = Object.fromEntries(
      Object.values(PARTY).map((p) => [p.character.name.split(' ')[0], rulesEdition(p.character, lookup)])
    );
    expect(editions).toEqual({ Vorm: '2014', "Ray'Quasar": '2014', Dratheous: '2024', Ogila: '2024' });
    expect(derive(PARTY['orc-zealot-barbarian'].character, lookup).rulesEdition).toBe('2024');
  });

  it('an SRD 5.2 background (Lando and Mclusky: Charlatan) is 2024; none or a 2014 one is 2014', () => {
    const ogila = PARTY['orc-zealot-barbarian'].character;
    expect(rulesEdition({ ...ogila, background: { kind: 'background', slug: 'charlatan' } }, lookup)).toBe('2024');
    expect(rulesEdition({ ...ogila, background: undefined }, lookup)).toBe('2014');
    expect(rulesEdition({ ...ogila, background: { kind: 'background', slug: 'custom-background' } }, lookup)).toBe('2014');
  });

  it('a recorded rulesEdition overrides the background', () => {
    // D&D Beyond's custom background is 2014-shaped even on an all-2024 build.
    const ogila = PARTY['orc-zealot-barbarian'].character;
    const custom = { ...ogila, background: { kind: 'background' as const, slug: 'custom-background' } };
    expect(rulesEdition({ ...custom, rulesEdition: '2024' }, lookup)).toBe('2024');
    expect(rulesEdition({ ...ogila, rulesEdition: '2014' }, lookup)).toBe('2014');
  });

  it('2024 gets every Hit Die back; 2014 half, at least one', () => {
    expect(longRestHitDiceRecovery(12, '2024')).toBe(12);
    expect(longRestHitDiceRecovery(12, '2014')).toBe(6);
    expect(longRestHitDiceRecovery(11, '2014')).toBe(5);
    expect(longRestHitDiceRecovery(1, '2014')).toBe(1);
    expect(longRestHitDiceRecovery(3, '2024')).toBe(3);
  });
});
