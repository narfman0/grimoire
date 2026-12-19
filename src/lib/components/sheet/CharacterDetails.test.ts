import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, within } from '@testing-library/svelte';
import CharacterDetails, { alignmentLabel } from './CharacterDetails.svelte';
import * as ray from '$lib/rules/__tests__/fixtures/tortle-chronurgy-wizard';

describe('CharacterDetails', () => {
  it('renders details with multiline text preserved and the alignment label', () => {
    const { getByTestId, getByText } = render(CharacterDetails, {
      props: { details: ray.CHARACTER.details, alignment: ray.CHARACTER.alignment }
    });
    expect(getByText('Neutral Good')).toBeTruthy();
    expect(getByText('Medium')).toBeTruthy();
    const allies = getByTestId('detail-alliesAndOrganizations').querySelector('p')!;
    expect(allies.textContent).toBe('=== Organizations ===\nCandlekeep and its protectors of secrets.\nThe Shields of Bryn Shander');
    expect(allies.className).toContain('whitespace-pre-wrap');
    expect(within(getByTestId('detail-backstory')).getByText(/Candlekeep/)).toBeTruthy();
  });

  it('edits and saves through the callback', async () => {
    const onSave = vi.fn();
    const { getByText, getByLabelText } = render(CharacterDetails, {
      props: { details: { size: 'Medium' }, alignment: 'neutral-good', advancement: { mode: 'milestone' }, onSave }
    });
    await fireEvent.click(getByText('✎ edit'));
    await fireEvent.input(getByLabelText('Eyes'), { target: { value: 'black' } });
    await fireEvent.input(getByLabelText('Flaws'), { target: { value: 'line 1\nline 2' } });
    await fireEvent.click(getByText('Save'));
    expect(onSave).toHaveBeenCalledWith({
      details: { size: 'Medium', eyes: 'black', flaws: 'line 1\nline 2' },
      alignment: 'neutral-good',
      advancement: { mode: 'milestone' }
    });
  });

  it('formats alignment shapes', () => {
    expect(alignmentLabel('NG')).toBe('Neutral Good');
    expect(alignmentLabel('chaotic-evil')).toBe('Chaotic Evil');
    expect(alignmentLabel(undefined)).toBe('');
  });
});
