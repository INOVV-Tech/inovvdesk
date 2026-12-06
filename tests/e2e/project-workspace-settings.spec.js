const { test, expect } = require('@playwright/test');
const { fixture, session, enabled, boardUrl } = require('./project-workspace-fixtures');

test('project settings keep the current task on mobile, including after validation', async ({ page }) => {
  const f = fixture();
  const admin = await session();
  const manager = await session(f.manager);
  try {
    await enabled(f, admin);
    await page.context().addCookies((await manager.r.storageState()).cookies);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(boardUrl(f.a.id));
    const settings = page.locator('[data-project-settings]');
    await settings.locator(':scope > summary').click();
    await expect(settings.locator('textarea[name=objective]')).toBeVisible();
    await expect(settings.locator('#project-settings-administration')).toHaveCount(0);

    const flow = settings.locator('#project-settings-workflow');
    await flow.locator('summary').click();
    await flow.locator('input[name=name]').fill('Implantação');
    await flow.locator('form').last().getByRole('button').click();
    await expect(flow.locator('select[name=visibility]')).toBeVisible();
    await expect(settings.locator('textarea[name=objective]')).toBeHidden();

    const access = settings.locator('#project-settings-access');
    await access.locator('summary').click();
    await expect(access.locator('form')).toHaveCount(2);
    await expect(access.locator('select[name=front_id]')).toBeVisible();

    const docs = settings.locator('#project-settings-documents');
    await docs.locator('summary').click();
    await docs.locator('[name=title]').fill('Manual da equipe');
    await docs.locator('button[type=submit]').click();
    await expect(docs.getByRole('alert')).toBeVisible();
    await expect(docs.locator('[name=title]')).toHaveValue('Manual da equipe');
    await docs.locator('[name=url]').fill('https://example.test/manual');
    await docs.locator('button[type=submit]').click();
    await expect(docs.locator('[name=url]')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Manual da equipe' })).toBeVisible();
    expect(await settings.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  } finally {
    await admin.r.dispose();
    await manager.r.dispose();
  }
});
