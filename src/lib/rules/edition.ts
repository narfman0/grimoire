// Which rules edition a character plays by, for the few rules that differ
// at the table and that the engine applies itself (today: how many Hit
// Dice a Long Rest gives back).
//
// The signal is the background. 2024 rules moved the ability-score
// increases onto the background, so every 2024 background row (SRD 5.2,
// players-handbook-2024, Wildspacer v2) carries `abilityChoices`; no 2014
// background does (players-handbook-2014: 0 of 20). Class rows don't
// separate editions — every core class resolves to its SRD 5.2 row,
// including for characters built on 2014 rules — and species rows are
// mixed (a 2014 Half-Orc on 2024 classes). A character with no background,
// or a 2014-shape one (a "custom background"), stays on 2014 rules —
// unless the document says otherwise: `rulesEdition` overrides the
// inference (D&D Beyond's custom background is 2014-shaped even on an
// all-2024 build, e.g. Dratheous).

import type { CharacterDocument, ContentLookup } from './types';

export type RulesEdition = '2014' | '2024';

export function rulesEdition(character: CharacterDocument, content: ContentLookup): RulesEdition {
  if (character.rulesEdition) return character.rulesEdition;
  if (!character.background) return '2014';
  const choices = content(character.background)?.data.abilityChoices;
  return Array.isArray(choices) && choices.length > 0 ? '2024' : '2014';
}

/** Hit Dice a Long Rest gives back for one class of `level` levels: all
 *  of them (2024) or half the total, at least one (2014). */
export function longRestHitDiceRecovery(level: number, edition: RulesEdition): number {
  return edition === '2024' ? level : Math.max(1, Math.floor(level / 2));
}
