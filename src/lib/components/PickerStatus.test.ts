import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';
import PickerStatus from './PickerStatus.svelte';
import InventoryPicker from './InventoryPicker.svelte';

describe('PickerStatus', () => {
  it('shows nothing while idle or once the list is in', () => {
    for (const status of ['idle', 'ready'] as const) {
      const { container } = render(PickerStatus, {
        props: { status, label: 'feats', onRetry: () => {} }
      });
      expect(container.textContent?.trim()).toBe('');
    }
  });

  it('shows a loading line while the list loads', () => {
    const { getByTestId } = render(PickerStatus, {
      props: { status: 'loading', label: 'feats', onRetry: () => {} }
    });
    expect(getByTestId('picker-loading').textContent).toContain('Loading feats');
  });

  it('offers a retry when the list failed to load', async () => {
    const onRetry = vi.fn();
    const { getByRole } = render(PickerStatus, {
      props: { status: 'error', label: 'spells', onRetry }
    });
    expect(getByRole('alert').textContent).toContain("Couldn't load spells");
    await fireEvent.click(getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('InventoryPicker while loading', () => {
  it('does not claim nothing matches before the items arrive', () => {
    const { queryByText } = render(InventoryPicker, { props: { items: [], loading: true } });
    expect(queryByText(/No items match/)).toBeNull();
  });
});
