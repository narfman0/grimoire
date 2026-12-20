// Live party view: the DM and a player both damage the same character on
// /c/<code>/table at the same moment; both hits land (vitals ops commute) and
// both screens show the sum. The character's own sheet, open in a third
// context, picks the change up and a non-vitals edit made there right after
// produces no conflict toast (the whole-document PATCH rebases instead).

import { expect, test } from '@playwright/test';
import {
  createCampaign,
  createCharacter,
  joinAndApprove,
  newPageAs,
  signup,
  slugify
} from './helpers';

test('party view: concurrent damage from two clients sums, sheet stays conflict-free', async ({
  browser,
  baseURL
}) => {
  const dm = await signup(baseURL!, 'e2e_pdm');
  const player = await signup(baseURL!, 'e2e_ppl');
  const { code } = await createCampaign(dm, 'Party View E2E');
  await joinAndApprove(dm, player, code);
  const name = 'Brannoc Stoneheart';
  const { characterId } = await createCharacter(player, name, { campaignCode: code });

  // Third context first: the owner's sheet, holding the pre-damage token.
  const sheet = await newPageAs(browser, player);
  await sheet.goto(`/characters/${player.username}/${slugify(name)}`);
  await expect(sheet.getByText('10 / 10').first()).toBeVisible();

  const dmPage = await newPageAs(browser, dm);
  const playerPage = await newPageAs(browser, player);
  await Promise.all([dmPage.goto(`/c/${code}/table`), playerPage.goto(`/c/${code}/table`)]);

  const dmCard = dmPage.getByTestId('party-member').filter({ hasText: name });
  const playerCard = playerPage.getByTestId('party-member').filter({ hasText: name });
  await expect(dmCard).toContainText('10/10');
  await expect(playerCard).toContainText('10/10');
  // Wait for the live stream so the 2 s budget below is about push, not poll.
  await expect(dmPage.getByTestId('live-indicator')).toHaveText('● live');
  await expect(playerPage.getByTestId('live-indicator')).toHaveText('● live');

  // DM picks 2, player picks 3, both tap at once.
  await dmCard.getByLabel(`HP amount for ${name}`).fill('2');
  await playerCard.getByLabel(`HP amount for ${name}`).fill('3');
  await Promise.all([
    dmCard.getByRole('button', { name: `Damage ${name} by 2` }).click(),
    playerCard.getByRole('button', { name: `Damage ${name} by 3` }).click()
  ]);

  await expect(dmCard).toContainText('5/10', { timeout: 2_000 });
  await expect(playerCard).toContainText('5/10', { timeout: 2_000 });
  // The DM sees who did the other hit.
  await expect(dmPage.getByTestId('activity-entry').filter({ hasText: player.username }).first()).toBeVisible();

  // The sheet, still on its pre-damage token, edits a non-vitals field.
  const gp = sheet.getByLabel('GP', { exact: true });
  await gp.fill('7');
  await gp.press('Tab');
  await expect(sheet.getByText('5 / 10').first()).toBeVisible();
  await sheet.waitForTimeout(1_000);
  await expect(sheet.getByText(/conflicted/i)).toHaveCount(0);

  const res = await player.api.get(`/api/characters/${characterId}`);
  const body = (await res.json()) as { document: { currentHp: number; currency?: { gp?: number } } };
  expect(body.document.currentHp).toBe(5);
  expect(body.document.currency?.gp).toBe(7);

  for (const p of [sheet, dmPage, playerPage]) await p.context().close();
});

test('party view: the DM restricts the table from its settings and open pages follow', async ({
  browser,
  baseURL
}) => {
  const dm = await signup(baseURL!, 'e2e_sdm');
  const player = await signup(baseURL!, 'e2e_spl');
  const other = await signup(baseURL!, 'e2e_sot');
  const { code } = await createCampaign(dm, 'Table Settings E2E');
  await joinAndApprove(dm, player, code);
  await joinAndApprove(dm, other, code);
  await createCharacter(player, 'Mira Quickstep', { campaignCode: code });
  await createCharacter(other, 'Tovan Ash', { campaignCode: code });

  const dmPage = await newPageAs(browser, dm);
  const playerPage = await newPageAs(browser, player);
  await Promise.all([dmPage.goto(`/c/${code}/table`), playerPage.goto(`/c/${code}/table`)]);
  const othersCard = playerPage.getByTestId('party-member').filter({ hasText: 'Tovan Ash' });
  const ownCard = playerPage.getByTestId('party-member').filter({ hasText: 'Mira Quickstep' });
  // Open by default: the player can damage someone else's character.
  await expect(othersCard.getByRole('button', { name: 'Damage Tovan Ash by 1' })).toBeVisible();
  // Players have no settings button.
  await expect(playerPage.getByRole('button', { name: '⚙ Settings' })).toHaveCount(0);

  await dmPage.getByRole('button', { name: '⚙ Settings' }).click();
  const box = dmPage.getByLabel("Adjust other players' HP, slots, resources and conditions");
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(dmPage.getByText('restricted')).toBeVisible();

  // The player's page, never reloaded, loses the controls on the other card
  // (next dashboard poll) but keeps them on their own.
  await expect(othersCard.getByRole('button', { name: 'Damage Tovan Ash by 1' })).toHaveCount(0, { timeout: 20_000 });
  await expect(ownCard.getByRole('button', { name: 'Damage Mira Quickstep by 1' })).toBeVisible();

  // And the switch is the campaign's: the campaign page shows it restricted.
  await dmPage.goto(`/c/${code}`);
  await expect(dmPage.getByLabel("Adjust other players' HP, slots, resources and conditions")).not.toBeChecked();

  for (const p of [dmPage, playerPage]) await p.context().close();
});
