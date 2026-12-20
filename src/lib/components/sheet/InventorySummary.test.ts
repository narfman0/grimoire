import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, within } from '@testing-library/svelte';
import InventorySummary from './InventorySummary.svelte';
import { loadAllPacks } from '$lib/rules/__tests__/setup/load-packs';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';
import { inventoryRows, totalCarriedWeight } from './sheet-model';

const rows = inventoryRows(ray.CHARACTER, ray.makeLookup(loadAllPacks()));

function setup() {
  const onCurrency = vi.fn();
  const onAddCustom = vi.fn();
  const r = render(InventorySummary, {
    props: {
      currency: ray.CHARACTER.currency,
      weightCarried: totalCarriedWeight(rows),
      encumbered: 90,
      pushDragLift: 180,
      rows,
      attunementMax: 3,
      onCurrency,
      onAddCustom
    }
  });
  return { ...r, onCurrency, onAddCustom };
}

describe('InventorySummary', () => {
  it('shows coins, carrying numbers and attuned items like the PDF', () => {
    const { getByLabelText } = setup();
    expect((getByLabelText('GP') as HTMLInputElement).value).toBe('198');
    expect((getByLabelText('PP') as HTMLInputElement).value).toBe('14');
    const carrying = getByLabelText('Carrying');
    expect(within(carrying).getByText('151 lb.')).toBeTruthy();
    expect(within(carrying).getByText('90 lb.')).toBeTruthy();
    expect(within(carrying).getByText('180 lb.')).toBeTruthy();
    const attuned = getByLabelText('Attuned Magic Items');
    expect(within(attuned).getByText('1 / 3')).toBeTruthy();
    expect(within(attuned).getByText('Amulet of Health')).toBeTruthy();
  });

  it('edits currency through the callback', async () => {
    const { getByLabelText, onCurrency } = setup();
    const sp = getByLabelText('SP') as HTMLInputElement;
    await fireEvent.change(sp, { target: { value: '12' } });
    expect(onCurrency).toHaveBeenCalledWith('sp', 12);
  });

  it('adds a free-text item', async () => {
    const { getByPlaceholderText, getByText, onAddCustom } = setup();
    await fireEvent.input(getByPlaceholderText('e.g. Lucky coin'), { target: { value: 'Lucky coin' } });
    await fireEvent.click(getByText('+ Add custom'));
    expect(onAddCustom).toHaveBeenCalledWith({ name: 'Lucky coin', quantity: 1, weight: null });
  });
});
