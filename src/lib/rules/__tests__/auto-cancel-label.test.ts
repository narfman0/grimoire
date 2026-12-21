// The activation panel printed "[object Object]" for 2024 Rage's
// `{wearing: 'armor.heavy'}` auto-cancel entry; entries now get a label.
import { describe, it, expect } from 'vitest';
import { autoCancelLabel } from '../activations';

describe('autoCancelLabel', () => {
  it('labels conditions and equipment predicates', () => {
    expect(autoCancelLabel('incapacitated')).toBe('incapacitated');
    expect(autoCancelLabel({ wearing: 'armor.heavy' })).toBe('wearing heavy armor');
    expect(autoCancelLabel({ wearing: 'shield' })).toBe('wielding a shield');
  });
});
