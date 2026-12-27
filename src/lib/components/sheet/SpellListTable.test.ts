import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, within } from '@testing-library/svelte';
import SpellListTable from './SpellListTable.svelte';
import { derive } from '$lib/rules/derive';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';
import { spellTable } from './sheet-model';

const lookup = ray.makeLookup(loadAllPacks());
const derived = derive(ray.CHARACTER, lookup);
const groups = spellTable(ray.CHARACTER, derived, lookup);

function setup() {
  const onTogglePrepared = vi.fn();
  const r = render(SpellListTable, {
    props: { groups, className: 'Wizard', ability: 'int', saveDC: 17, attackBonus: 9, onTogglePrepared }
  });
  return { ...r, onTogglePrepared };
}

describe('SpellListTable', () => {
  it('renders the spellcasting header', () => {
    const { getByLabelText } = setup();
    const header = getByLabelText('Spellcasting header');
    expect(within(header).getByText('Wizard')).toBeTruthy();
    expect(within(header).getByText('INT')).toBeTruthy();
    expect(within(header).getByText('17')).toBeTruthy();
    expect(within(header).getByText('+9')).toBeTruthy();
  });

  it('groups by level with slot counts and PDF-like columns', () => {
    const { getByTestId } = setup();
    const sixth = getByTestId('spell-level-6');
    expect(within(sixth).getByText(/6th Level/)).toBeTruthy();
    expect(within(sixth).getByText(/1 Slots/)).toBeTruthy();
    const cantrips = getByTestId('spell-level-0');
    const fireBolt = within(cantrips).getByText('Fire Bolt').closest('tr')!;
    const cells = [...fireBolt.querySelectorAll('td')].map((td) => td.textContent?.trim());
    expect(cells.slice(1, 9)).toEqual(['Fire Bolt', 'Wizard', '+9', '3d10 Fire', '1A', '120 ft.', 'V,S', 'Instantaneous']);
    expect(within(cantrips).getByText('Driftglobe')).toBeTruthy();
    const third = getByTestId('spell-level-3');
    expect(within(third).getByText('Phantom Steed').closest('td')!.textContent).toContain('[R]');
  });

  it('toggles preparation through the callback', async () => {
    const { getByLabelText, onTogglePrepared } = setup();
    const web = getByLabelText('Prepared: Web') as HTMLInputElement;
    expect(web.checked).toBe(true);
    await fireEvent.click(web);
    expect(onTogglePrepared).toHaveBeenCalledWith('web', false);
  });
});
