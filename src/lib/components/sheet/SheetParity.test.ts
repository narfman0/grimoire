// Sheet sections added for D&D Beyond parity, rendered from Ray'Quasar's
// real derive() output (party fixture + in-repo packs) so the assertions
// read like his PDF: P/E skill markers, Save DC, the three passives,
// Proficiencies & Training, Weapon Attacks & Cantrips, and Actions grouped
// by action economy.

import { describe, it, expect } from 'vitest';
import { render, within } from '@testing-library/svelte';
import Sheet from '../Sheet.svelte';
import { derive } from '$lib/rules/derive';
import { serializeDerivedClient } from '$lib/rules/serialize-derived';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';

const PACKS = loadAllPacks();
const lookup = ray.makeLookup(PACKS);
const derived = serializeDerivedClient(derive(ray.CHARACTER, lookup));

function renderSheet() {
  return render(Sheet, { props: { derived, contentLookup: lookup } });
}

describe('Sheet — D&D Beyond parity sections (Ray)', () => {
  it('shows the ability Save DC in the top stats', () => {
    const { getByText } = renderSheet();
    const tile = getByText('Save DC').parentElement!;
    expect(within(tile).getByText('17')).toBeTruthy();
  });

  it('marks expertise (E) and proficiency (P) on skills', () => {
    const { getByTitle } = renderSheet();
    const arcana = getByTitle('Roll Arcana');
    expect(within(arcana).getByText('E')).toBeTruthy();
    expect(within(arcana).getByText('+13')).toBeTruthy();
    const acrobatics = getByTitle('Roll Acrobatics');
    expect(within(acrobatics).getByText('P')).toBeTruthy();
    expect(within(acrobatics).getByText('+5')).toBeTruthy();
    expect(within(getByTitle('Roll Athletics')).queryByText('P')).toBeNull();
  });

  it('lists passive perception / insight / investigation', () => {
    const { getByLabelText } = renderSheet();
    const senses = getByLabelText('Senses');
    const rowValue = (label: string) =>
      within(senses).getByText(label).previousElementSibling?.textContent;
    expect(rowValue('Passive Perception')).toBe('10');
    expect(rowValue('Passive Insight')).toBe('10');
    expect(rowValue('Passive Investigation')).toBe('19');
  });

  it('shows an empty Defenses box and Saving Throw Modifiers', () => {
    const { getByLabelText } = renderSheet();
    expect(within(getByLabelText('Defenses')).getByText('None')).toBeTruthy();
    expect(within(getByLabelText('Saving Throw Modifiers')).getByText('None')).toBeTruthy();
  });

  it('lists Proficiencies & Training', () => {
    const { getByLabelText } = renderSheet();
    const box = getByLabelText('Proficiencies & Training');
    // A 2014 wizard's short list, as D&D Beyond shows it.
    expect(within(box).getByText('Dagger, Dart, Light Crossbow, Quarterstaff, Sling')).toBeTruthy();
    expect(within(box).getByText('Common, Draconic, Dwarvish, Elvish')).toBeTruthy();
  });

  it('tabulates weapon attacks & cantrips like the PDF', () => {
    const { getByLabelText } = renderSheet();
    const table = getByLabelText('Weapon Attacks & Cantrips');
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent?.trim().replace(/\s+/g, ' '))
    );
    expect(rows).toContainEqual(['Quarterstaff', '+2', '1d6-2 Bludgeoning 1d8-2 Bludgeoning (two-handed)', 'Simple, Versatile, Topple']);
    expect(rows).toContainEqual(['Fire Bolt', '+9', '3d10 Fire', 'V/S']);
    expect(rows).toContainEqual(['Claws', '+2', '1d6-2 Slashing', '']);
    // Unequipped weapons stay out.
    expect(rows.find((r) => r[0] === 'Dagger')).toBeUndefined();
  });

  it('groups features by action economy with uses', () => {
    const { getByTestId } = renderSheet();
    const actions = getByTestId('economy-action');
    expect(within(actions).getByText(/Attack, Magic, Dash, Disengage/)).toBeTruthy();
    expect(within(actions).getByText('Momentary Stasis')).toBeTruthy();
    expect(within(actions).getByText('• 5 / Long Rest')).toBeTruthy();
    expect(within(actions).getByText('Shell Defense: Withdraw')).toBeTruthy();
    const bonus = getByTestId('economy-bonus');
    expect(within(bonus).getByText('Shell Defense: Emerge')).toBeTruthy();
    const reactions = getByTestId('economy-reaction');
    expect(within(reactions).getByText('Chronal Shift')).toBeTruthy();
    expect(within(reactions).getByText('• 2 / Long Rest')).toBeTruthy();
    const other = getByTestId('economy-other');
    expect(within(other).getByText('Arcane Abeyance')).toBeTruthy();
    expect(within(other).getByText('Sorcery Points (Metamagic Adept)')).toBeTruthy();
  });
});
