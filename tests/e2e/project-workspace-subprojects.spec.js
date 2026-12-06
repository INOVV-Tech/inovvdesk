const { test, expect } = require('@playwright/test');
const { fixture, session, enabled, boardUrl, scalar, count } = require('./project-workspace-fixtures');
const { php } = require('./helpers');

test('subproject teams, private deliveries and one-level navigation', async ({ page }) => {
  const f = fixture();
  const sessions = [];
  async function login(person) {
    const actor = await session(person);
    sessions.push(actor);
    return actor;
  }
  try {
    const admin = await login();
    await enabled(f, admin);
    const manager = await login(f.manager);
    const lead = f.user();
    const contributor = f.user();
    const childName = f.name + ' Migration';
    await page.context().addCookies((await manager.r.storageState()).cookies);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(boardUrl(f.a.id));
    const create = page.locator('.project-child-create');
    await create.locator('summary').click();
    await create.locator('[name=name]').fill(childName);
    await create.locator('[name=manager_id]').selectOption(String(lead.id));
    await create.locator('[type=checkbox][value="' + contributor.id + '"]').check();
    await create.getByRole('button').click();
    const children = page.locator('[data-project-children]');
    await expect(children.getByRole('link', { name: childName })).toBeVisible();
    const child = Number(scalar('SELECT id FROM project_boards WHERE parent_board_id=' + f.a.id));
    expect(count('project_lists WHERE is_done=1 AND board_id=' + child)).toBe(1);
    expect(count('project_board_members WHERE board_id=' + child)).toBe(2);

    const childManager = await login(lead);
    const delivery = f.name + ' Private delivery';
    expect((await childManager.form(child, 'delivery', { name: delivery, owner_id: lead.id, due_date: '2027-01-03' })).status()).toBe(303);
    const task = f.card('Validate access', { id: child, open: Number(scalar('SELECT MIN(id) FROM project_lists WHERE board_id=' + child)) });
    expect((await childManager.form(child, 'block', { card_id: task, reason: 'Waiting for access', next_actor: 'Support' })).status()).toBe(303);
    await page.reload();
    await expect(children).toContainText(delivery);
    await expect(children).toContainText(/(?:Impedimentos|Blockers) \(1\)/i);
    await children.getByRole('link', { name: childName }).click();
    await expect(page.locator('.project-board-title')).toHaveText(childName);
    await expect(page.locator('.project-board-back').last()).toHaveAttribute('href', /board_id=/);
    expect(await page.locator('.project-child-create').count()).toBe(0);
    expect((await manager.form(child, 'settings', { objective: 'readonly' })).status()).toBe(403);
    expect((await childManager.form(child, 'subproject', { name: 'Grandchild', manager_id: lead.id })).status()).toBe(409);
    expect((await admin.form(child, 'pause')).status()).toBe(409);
    expect((await admin.post('project-board-delete', { id: f.a.id })).status()).toBe(409);

    const member = await login(contributor);
    expect(await (await member.r.get('/index.php?page=projects')).text()).toContain(childName);
    expect((await member.r.get(boardUrl(child), { maxRedirects: 0 })).status()).toBe(200);
    expect((await member.r.get(boardUrl(f.a.id), { maxRedirects: 0 })).status()).toBe(302);
    const company = await login(f.agent);
    php("define('BASE_PATH',getcwd()); require 'config.php'; require 'includes/database.php'; require 'includes/functions.php'; project_board_sync_company_memberships(" + f.agent.id + ",[" + f.org + "]);");
    for (const actor of [company, await login(f.viewer)]) {
      const overview = await (await actor.r.get(boardUrl(f.a.id))).text();
      expect(overview).not.toContain(childName);
      expect(overview).not.toContain(delivery);
      expect(await (await actor.r.get('/index.php?page=projects')).text()).not.toContain(childName);
      expect((await actor.r.get(boardUrl(child), { maxRedirects: 0 })).status()).toBe(302);
      expect((await actor.form(f.a.id, 'subproject', { name: 'Denied', manager_id: lead.id })).status()).toBe(403);
    }
    const invalid = await manager.form(f.a.id, 'subproject', { name: 'Rollback', manager_id: lead.id, 'member_ids[]': f.client.id });
    expect(invalid.status()).toBe(400);
    expect((await childManager.post('project-board-member-remove', { board_id: child, user_id: contributor.id })).status()).toBe(200);
    expect((await member.r.get(boardUrl(child), { maxRedirects: 0 })).status()).toBe(302);
    expect(await (await member.r.get('/index.php?page=projects')).text()).not.toContain(childName);
    expect(count('project_boards WHERE parent_board_id=' + f.a.id)).toBe(1);
  } finally {
    await Promise.all(sessions.map(actor => actor.r.dispose()));
  }
});
