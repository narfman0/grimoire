import { describe, expect, it } from 'vitest';
import { tableAccess } from '../access';

const ids = ['ann', 'bob'];
const open = { editOthersVitals: true, planForOthers: true };
const closed = { editOthersVitals: false, planForOthers: false };

describe('tableAccess', () => {
  it('gives everyone every card while the table is open', () => {
    expect(tableAccess(ids, { isDm: false, ownIds: ['ann'] }, open)).toEqual({
      ann: { vitals: true, economy: true },
      bob: { vitals: true, economy: true }
    });
  });

  it('keeps a player to their own card when the DM restricts the table', () => {
    expect(tableAccess(ids, { isDm: false, ownIds: ['ann'] }, closed)).toEqual({
      ann: { vitals: true, economy: true },
      bob: { vitals: false, economy: false }
    });
  });

  it('the two switches are independent', () => {
    expect(tableAccess(['bob'], { isDm: false, ownIds: [] }, { editOthersVitals: false, planForOthers: true })).toEqual({
      bob: { vitals: false, economy: true }
    });
  });

  it('the DM always may', () => {
    expect(tableAccess(ids, { isDm: true, ownIds: [] }, closed)).toEqual({
      ann: { vitals: true, economy: true },
      bob: { vitals: true, economy: true }
    });
  });
});
