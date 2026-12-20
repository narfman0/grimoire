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
  await dmCard.getByRole('button', { name: '2', exact: true }).click();
  await playerCard.getByRole('button', { name: '3', exact: true }).click();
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
