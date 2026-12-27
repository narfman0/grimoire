import { describe, expect, it } from 'vitest';
import { storableSpells, storeProblem } from './spell-storage';

const spell = (slug: string, level: number, source = 'srd') => ({ slug, level, source });

describe('spell storage form', () => {
  // Regression: the Ring of Spell Storing offered cantrips and 6th-level
  // spells, and listed a spell twice when the SRD and a book both had it.
  it('offers each level 1+ spell that fits, once', () => {
    const options = [
      spell('light', 0),
      spell('shield', 1),
      spell('shield', 1, 'phb'),
      spell('slow', 3),
      spell('wall-of-force', 5),
      spell('heal', 6)
    ];
    expect(storableSpells(options, 5).map((s) => s.slug)).toEqual(['shield', 'slow', 'wall-of-force']);
    expect(storableSpells(options, 2).map((s) => s.slug)).toEqual(['shield']);
    expect(storableSpells(options, 0)).toEqual([]);
  });

  it('refuses a level under the spell or over what is free', () => {
    expect(storeProblem(3, 2, 5)).toBe('At least level 3');
    expect(storeProblem(1, 4, 3)).toBe('Only 3 levels free');
    expect(storeProblem(1, 2, 1)).toBe('Only 1 level free');
    expect(storeProblem(1, NaN, 5)).toBe('At least level 1');
    expect(storeProblem(1, 5, 5)).toBeNull();
  });
});
