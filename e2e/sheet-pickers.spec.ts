// Character sheet pickers load their option lists when they open.
//
// The sheet's page data carries only the picker entries the sheet names;
// opening a picker fetches its kind's whole list from
// GET /api/characters/[id]/options (once per page life). This drives the
// feat, item and spell pickers end to end: nothing is fetched before a
// picker opens (bar the no-background prompt, a picker already on screen),
// opening it loads the list, and adding from it still lands on the sheet.

import { test, expect, type Page } from '@playwright/test';
import { signup, newPageAs, minCharacterDocument, slugify } from './helpers';

function optionsRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (/^\/api\/characters\/[^/]+\/options$/.test(url.pathname) && !url.searchParams.has('slugs')) {
      seen.push(url.searchParams.get('kind') ?? '');
    }
  });
  return seen;
}

test('opening a picker loads its options; adding a feat, item and spell works', async ({
  browser,
  baseURL
}) => {
  const owner = await signup(baseURL!, 'e2e_pick');
  const name = 'Quillon Ashgrove';
  const doc = {
    ...minCharacterDocument(name),
    classes: [{ slug: 'wizard', level: 1, hpRolledPerLevel: [6] }],
    abilityScores: { str: 8, dex: 14, con: 12, int: 16, wis: 10, cha: 10 }
  };
  const created = await owner.api.post('/api/characters', { data: { name, document: doc } });
  expect(created.ok()).toBe(true);

  const page = await newPageAs(browser, owner);
  const fetched = optionsRequests(page);
  await page.goto(`/characters/${owner.username}/${slugify(name)}`);
  await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
  // No background yet: that prompt is a picker already on screen, so it
  // loads backgrounds straight away. Nothing else loads before it opens.
  const bgSelect = page.locator('select').filter({ has: page.locator('option', { hasText: '— pick background —' }) });
  await expect(bgSelect.locator('option', { hasText: 'Sage' })).toHaveCount(1);
  expect(fetched).toEqual(['background']);

  // Feat picker: opening it fetches feats; pick Alert and add it.
  const featsLoaded = page.waitForResponse(
    (r) => r.url().includes('/options?') && r.url().includes('kind=feat') && !r.url().includes('slugs=')
  );
  await page.getByRole('button', { name: '+ add feat' }).click();
  expect((await featsLoaded).ok()).toBe(true);
  const featSelect = page.locator('select').filter({ has: page.locator('option', { hasText: '— pick a feat —' }) });
  await expect(featSelect.locator('option', { hasText: /^Alert/ })).toHaveCount(1);
  await featSelect.selectOption({ label: (await featSelect.locator('option', { hasText: /^Alert/ }).textContent())!.trim() });
  // The whole list ships without prose; the added feat's entry (prose for
  // its hover) is fetched once it's on the sheet.
  const described = page.waitForResponse(
    (r) => r.url().includes('kind=feat') && r.url().includes('slugs=alert')
  );
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(page.getByRole('button', { name: '+ add feat' })).toBeVisible();
  await expect(page.locator('section', { hasText: 'Feats' }).getByText('Alert').first()).toBeVisible();
  const prose = (await (await described).json()).options[0];
  expect(prose).toMatchObject({ slug: 'alert', description: expect.any(String) });

  // Item picker: the dialog loads items, then a search + click adds one.
  await page.getByRole('button', { name: /Add item/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add inventory item' });
  await dialog.getByPlaceholder('Search items…').fill('Longsword');
  await dialog.getByRole('button', { name: /^Longsword/ }).first().click();
  await expect(page.getByTestId('inventory-row').filter({ hasText: 'Longsword' })).toHaveCount(1);

  // Spell manager: opening it loads spells; add Magic Missile.
  await page.getByRole('button', { name: 'Manage spells' }).click();
  const modal = page.getByRole('dialog').filter({ hasText: 'Manage spells' });
  const spellSelect = modal.locator('select').nth(1);
  await expect(spellSelect.locator('option', { hasText: /^Magic Missile/ })).toHaveCount(1);
  await spellSelect.selectOption({ label: (await spellSelect.locator('option', { hasText: /^Magic Missile/ }).textContent())!.trim() });
  await modal.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(modal.locator('li', { hasText: 'Magic Missile' })).toBeVisible();
  await expect(spellSelect.locator('option', { hasText: /^Magic Missile.*· known/ })).toHaveCount(1);

  // Each list was fetched once, only when its picker opened.
  expect(fetched.sort()).toEqual(['background', 'feat', 'item', 'spell']);

  await page.context().close();
});
