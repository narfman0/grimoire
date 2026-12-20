import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/svelte';
import PartyDashboard from './PartyDashboard.svelte';
import type { PartyDashboard as Dashboard } from '$lib/dashboard/types';
import { vitalsOf } from '$lib/rules/vitals-ops';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function sample(): Dashboard {
  return {
    campaign: { name: 'Night Market' },
    permissions: { actForOthers: true, editOthersVitals: true, planForOthers: true },
    party: [
      {
        id: ID(1),
        name: 'Aria',
        portrait: null,
        classLine: 'Wizard 5',
        level: 5,
        hasSheet: true,
        currentHp: 12,
        maxHp: 27,
        tempHp: 4,
        ac: 13,
        conditions: ['prone'],
        concentrating: 'Haste',
        deathSaves: null,
        spellSlots: [
          { level: 1, max: 4, used: 1 },
          { level: 3, max: 2, used: 2 }
        ],
        resources: [{ id: 'arcane-recovery', name: 'Arcane Recovery', current: 1, max: 1 }],
        inventory: [{ name: 'Quarterstaff', equipped: true, attuned: false, charges: null }],
        updatedAt: 1000,
        vitals: {
          ...vitalsOf({ currentHp: 12, tempHp: 4, conditions: ['prone'], concentrating: { label: 'Haste' } }),
          resourcesSpent: { 'spell-slot/L1': 1, 'spell-slot/L3': 2 }
        },
        limits: {
          maxHp: 27,
          resources: { 'spell-slot/L1': 4, 'spell-slot/L3': 2, 'arcane-recovery': 1 },
          hitDice: { wizard: 5 }
        },
        pools: [
          { key: 'spell-slot/L1', name: 'Level 1', max: 4, group: 'slot', level: 1 },
          { key: 'spell-slot/L3', name: 'Level 3', max: 2, group: 'slot', level: 3 },
          { key: 'arcane-recovery', name: 'Arcane Recovery', max: 1, group: 'class' }
        ],
        hitDice: [{ classSlug: 'wizard', name: 'Wizard', die: 6, total: 5 }],
        speed: 30,
        recentOpIds: []
      },
      {
        id: ID(2),
        name: 'Stub',
        portrait: null,
        classLine: '',
        level: 0,
        hasSheet: false,
        currentHp: null,
        maxHp: null,
        tempHp: 0,
        ac: null,
        conditions: [],
        concentrating: null,
        deathSaves: null,
        spellSlots: [],
        resources: [],
        inventory: [],
        updatedAt: 1000,
        vitals: null,
        limits: null,
        pools: [],
        hitDice: [],
        speed: null,
        recentOpIds: []
      }
    ],
    encounter: {
      id: ID(3),
      name: 'Ambush',
      status: 'live',
      round: 3,
      activeParticipantId: ID(5),
      combatants: [
        {
          id: ID(4),
          name: 'Aria',
          kind: 'pc',
          characterId: ID(1),
          initiative: 18,
          currentHp: 12,
          maxHp: 27,
          tempHp: 4,
          hpBucket: 'bloodied',
          conditions: ['prone'],
          concentrating: 'Haste'
        },
        {
          id: ID(5),
          name: 'Enemy 1',
          kind: 'monster',
          characterId: null,
          initiative: 12,
          currentHp: null,
          maxHp: null,
          tempHp: 0,
          hpBucket: 'critical',
          conditions: [],
          concentrating: null
        }
      ]
    },
    log: [
      {
        id: 'l1',
        at: Date.UTC(2026, 10, 1, 20, 15),
        source: 'combat',
        kind: 'combat',
        isPrivate: false,
        amendsId: null,
        amendedById: null,
        actorName: null,
        restorable: false,
        characterIds: [ID(1)],
        summary: 'Aria: Fire Bolt → Enemy 1 (hit, 9 dmg)',
        encounterName: 'Ambush',
        round: 2,
        hpBefore: null,
        hpAfter: null,
        redacted: true
      }
    ]
  };
}

describe('PartyDashboard', () => {
  it('renders party vitals, slots, encounter order and the log', () => {
    const { getAllByTestId, getByText, container } = render(PartyDashboard, {
      props: { data: sample(), status: 'open' }
    });
    expect(getByText('Night Market')).toBeTruthy();
    const members = getAllByTestId('party-member');
    expect(members).toHaveLength(2);
    expect(members[0].textContent).toContain('Wizard 5');
    expect(members[0].textContent).toContain('+4 temp');
    expect(members[0].textContent).toContain('◎ Haste');
    expect(members[0].textContent).toContain('Arcane Recovery');
    expect(members[0].textContent).toContain('Quarterstaff');
    expect(members[1].textContent).toContain('No sheet yet');

    const combatants = getAllByTestId('combatant');
    expect(combatants.map((c) => c.getAttribute('aria-current'))).toEqual([null, 'step']);
    // The unrevealed enemy shows its bucket, never numbers.
    expect(combatants[1].textContent).toContain('Critical');
    expect(combatants[1].querySelector('[role="meter"]')).toBeNull();

    expect(getAllByTestId('log-entry')[0].textContent).toContain('Fire Bolt');
    // Read-only: no inputs, and the only buttons expand/collapse a card.
    expect(container.querySelectorAll('input, select')).toHaveLength(0);
    for (const b of container.querySelectorAll('button')) {
      expect(b.hasAttribute('aria-expanded')).toBe(true);
    }
  });

  it('read-only cards expand to show pools without any controls', async () => {
    const { getAllByTestId, getByLabelText, container } = render(PartyDashboard, {
      props: { data: sample(), status: 'open' }
    });
    getByLabelText('Expand Aria').click();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(getAllByTestId('pool').map((p) => p.getAttribute('data-pool'))).toEqual([
      'Level 1',
      'Level 3',
      'Arcane Recovery'
    ]);
    expect(container.querySelectorAll('input, select')).toHaveLength(0);
  });

  it('dispatches vitals ops for party members the viewer may edit', async () => {
    const ops: unknown[] = [];
    const { getAllByTestId, getByLabelText, findByLabelText, findAllByLabelText } = render(PartyDashboard, {
      props: { data: sample(), status: 'open', access: { [ID(1)]: { vitals: true, economy: true } } },
      events: { ops: (e) => ops.push(e.detail) }
    });
    // One quick-HP row: Aria only (no access to the stub, no DM strip).
    expect(getAllByTestId('quick-hp')).toHaveLength(1);
    getByLabelText('Damage Aria by 1').click();
    const input = getByLabelText('HP amount for Aria') as HTMLInputElement;
    input.value = '6';
    input.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 0));
    getByLabelText('Heal Aria by 6').click();

    getByLabelText('Expand Aria').click();
    (await findAllByLabelText('Spend Level 1 (3 of 4 left)'))[0].click();
    (await findByLabelText('Remove prone from Aria')).click();
    (await findByLabelText('Raise exhaustion')).click();
    (await findByLabelText('Movement +5 ft')).click();
    expect(ops).toEqual([
      { characterId: ID(1), ops: [{ op: 'damage', amount: 1 }] },
      { characterId: ID(1), ops: [{ op: 'heal', amount: 6 }] },
      { characterId: ID(1), ops: [{ op: 'spend', key: 'spell-slot/L1' }] },
      { characterId: ID(1), ops: [{ op: 'removeCondition', condition: 'prone' }] },
      { characterId: ID(1), ops: [{ op: 'conditionLevel', condition: 'exhaustion', delta: 1 }] },
      { characterId: ID(1), ops: [{ op: 'movement', delta: 5 }] }
    ]);
  });

  it('spell slots are tappable on the collapsed card, and there are no preset HP amounts', async () => {
    const ops: unknown[] = [];
    const { getAllByLabelText, getByTestId, queryAllByRole } = render(PartyDashboard, {
      props: { data: sample(), status: 'open', access: { [ID(1)]: { vitals: true, economy: true } } },
      events: { ops: (e) => ops.push(e.detail) }
    });
    // Collapsed: no expand needed to spend or restore a slot.
    getAllByLabelText('Spend Level 1 (3 of 4 left)')[0].click();
    // The HP row is just −, a typed amount and +.
    expect(getByTestId('quick-hp').querySelectorAll('button')).toHaveLength(2);
    expect(queryAllByRole('group', { name: 'Amount' })).toHaveLength(0);
    expect(ops).toEqual([{ characterId: ID(1), ops: [{ op: 'spend', key: 'spell-slot/L1' }] }]);
  });

  it('activation pools (Rage) are tappable and show when active', async () => {
    const data = sample();
    const aria = data.party[0];
    aria.pools.push({ key: 'rage', name: 'Rage', max: 4, group: 'activation' });
    aria.limits = { ...aria.limits!, activations: { rage: { name: 'Rage', usesMax: 4 } } };
    aria.vitals = { ...aria.vitals!, activations: { rage: { active: true, usesRemaining: 1 } } };
    const ops: unknown[] = [];
    const { getByTestId, getByLabelText, findByText, findAllByLabelText } = render(PartyDashboard, {
      props: { data, status: 'open', access: { [ID(1)]: { vitals: true, economy: true } } },
      events: { ops: (e) => ops.push(e.detail) }
    });
    expect(getByTestId('active-activation').textContent).toBe('Raging');
    getByLabelText('Expand Aria').click();
    (await findAllByLabelText('Spend Rage (1 of 4 left)'))[0].click();
    (await findAllByLabelText('Restore Rage (1 of 4 left)'))[0].click();
    (await findByText('End Rage')).click();
    expect(ops).toEqual([
      { characterId: ID(1), ops: [{ op: 'spendActivation', id: 'rage' }] },
      { characterId: ID(1), ops: [{ op: 'restoreActivation', id: 'rage' }] },
      { characterId: ID(1), ops: [{ op: 'activate', id: 'rage', on: false }] }
    ]);
  });

  it('DM strip controls still dispatch relative adjustments for combatants', async () => {
    const events: unknown[] = [];
    const { getAllByTestId } = render(PartyDashboard, {
      props: { data: sample(), status: 'open', editable: true },
      events: { adjust: (e) => events.push(e.detail) }
    });
    const controls = getAllByTestId('quick-hp');
    expect(controls).toHaveLength(2); // one per combatant
    const enemy = controls[1];
    const input = enemy.querySelector('input')!;
    input.value = '4';
    input.dispatchEvent(new Event('input'));
    enemy.querySelectorAll('button')[1].click();
    await Promise.resolve();
    expect(events).toEqual([
      { target: { kind: 'participant', id: ID(5), encounterId: ID(3) }, mode: 'heal', amount: 4 }
    ]);
  });

  it('tells a spectator when their link stopped working', () => {
    const { getByTestId } = render(PartyDashboard, { props: { data: sample(), status: 'gone' } });
    expect(getByTestId('dashboard-status').textContent).toContain('no longer valid');
  });
});
