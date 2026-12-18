// F03-T10..T12: hierarchical hours over the canonical time reader (contract v1). Never SQL on ticket_time_entries.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, dbQuery, phpAs, organization, agent, root, team, card, restrictedFront, internalTicket, supportTicket, language } = F;

test.afterAll(() => require('./f03-fixtures').resetPilotData());

const grant = (org, user) => phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1");
  echo json_encode(project_set_executive_access(${org}, ${user.id}, true, $admin));`);
const b64 = value => "json_decode(base64_decode('" + Buffer.from(JSON.stringify(value)).toString('base64') + "'),true)";

// Seeds one closed entry through the canonical writer, as the admin. Minutes are powers of two so sums decode.
function write(f, ticketId, cardId, minutes, worker) {
  const origin = cardId ? "['audience'=>'project_internal','project_card_id'=>" + cardId + ']' : 'null';
  const end = new Date(Date.parse('2026-11-10T09:00:00Z') + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const out = phpAs(f.adminId, `echo json_encode(time_entry_write(current_user(), ${ticketId || 'null'}, ${worker.id},
    ['started_at'=>'2026-11-10 09:00:00','ended_at'=>'${end}','duration_minutes'=>${minutes}], ${origin}));`);
  expect(out).toBeGreaterThan(0);
  return out;
}

// Calls the service as a user; exceptions come back as {error, code}.
function hours(user, level, id, group = [], period = { from: '2026-11-01', to: '2026-11-30' }) {
  return phpAs(user.id, `try { echo json_encode(project_hierarchy_time_totals(current_user(), '${level}', ${id}, ${b64(period)}, ${b64(group)})); }
    catch (Throwable $e) { echo json_encode(['error'=>get_class($e),'code'=>$e->getCode()]); }`);
}

function world() {
  const f = fixture();
  f.o2 = organization(f.name + ' O2');
  f.worker = agent(f, [f.org, f.o2], { ticket_scope: 'all' });
  f.lead = agent(f, [f.org], { ticket_scope: 'all' });
  f.front = agent(f, [f.org], { ticket_scope: 'all' });
  f.exec = agent(f, [f.org], { ticket_scope: 'organization' });
  f.execOwn = agent(f, [f.org], { ticket_scope: 'own' });
  f.rootA = root(f, ' RootA', f.org, { manager: [f.lead], contributor: [f.worker] });
  f.teamA = team(f, f.rootA, ' TeamA', { contributor: [f.worker, f.front] });
  f.rootB = root(f, ' RootB', f.o2, { contributor: [f.worker] });
  f.teamB = team(f, f.rootB, ' TeamB', { contributor: [f.worker] });
  f.secret = restrictedFront(f.teamA, f.name + ' Secret', [f.front, f.worker]);
  const rootCard = card(f, f.rootA, ' Root card'), teamCard = card(f, f.teamA, ' Team card');
  const secretCard = card(f, f.teamA, ' Secret card', f.secret), otherCard = card(f, f.teamB, ' Other card');
  const support1 = supportTicket(f, f.org, ' Support O1'), linked = supportTicket(f, f.org, ' Linked O1');
  const support2 = supportTicket(f, f.o2, ' Support O2');
  dbQuery(`INSERT INTO project_card_ticket_links (card_id,ticket_id) VALUES (${teamCard},${linked})`);
  write(f, null, rootCard, 10, f.worker); // root activity, card-only (unticketed)
  write(f, internalTicket(f, f.teamA, teamCard), null, 20, f.worker); // team, ticketed internal
  write(f, null, teamCard, 40, f.worker); // team, unticketed
  write(f, null, secretCard, 80, f.worker); // team, restricted front
  write(f, support1, null, 160, f.worker); // O1 support
  write(f, linked, null, 320, f.worker); // O1 support ticket linked to a card: still support
  write(f, null, otherCard, 640, f.worker); // O2 team
  write(f, support2, null, 1280, f.worker); // O2 support
  grant(f.org, f.exec); grant(f.org, f.execOwn);
  language([f.worker, f.lead, f.front, f.exec, f.execOwn]);
  return f;
}

const minutes = result => result.minutes;
const byProject = result => Object.fromEntries(result.rows.map(r => [r.project_id ?? 'support', r.minutes]));

test('@f03-t10 hierarchy totals: count once, unticketed included, fronts and companies isolated', async () => {
  const f = world(), admin = { id: f.adminId };
  // Admin: team = 20+40+80; project = root 10 + team; organization adds O1 support (160+320) and never O2.
  expect(minutes(hours(admin, 'team', f.teamA.id))).toBe(140);
  const project = hours(admin, 'project', f.rootA.id, ['project']);
  expect(byProject(project)).toEqual({ [f.rootA.id]: 10, [f.teamA.id]: 140 });
  expect(project.minutes).toBe(150);
  expect(project.entries).toBe(4);
  const org = hours(admin, 'organization', f.org, ['project']);
  expect(byProject(org)).toEqual({ support: 480, [f.rootA.id]: 10, [f.teamA.id]: 140 });
  expect(org.minutes).toBe(630);
  // Sum of groups = ungrouped total; the support remainder equals the support-only call.
  expect(minutes(hours(admin, 'organization', f.org))).toBe(630);
  expect(minutes(hours(admin, 'organization', f.org, [], { from: '2026-11-01', to: '2026-11-30', audience: 'support' }))).toBe(480);
  expect(minutes(hours(admin, 'organization', f.o2))).toBe(1920);
  // A day grouping splits the same total.
  expect(hours(admin, 'team', f.teamA.id, ['day']).rows).toEqual([expect.objectContaining({ worked_date: '2026-11-10', minutes: 140 })]);
  // Root manager reads the team but not the restricted front; no company totals without a grant.
  expect(minutes(hours(f.lead, 'team', f.teamA.id))).toBe(60);
  expect(byProject(hours(f.lead, 'project', f.rootA.id, ['project']))).toEqual({ [f.rootA.id]: 10, [f.teamA.id]: 60 });
  expect(hours(f.lead, 'organization', f.org)).toEqual({ error: 'DomainException', code: 403 });
  // Front member sees the restricted front.
  expect(minutes(hours(f.front, 'team', f.teamA.id))).toBe(140);
  // Executive: O1 projects without the restricted front, plus O1 support in ticket_scope; never O2.
  expect(byProject(hours(f.exec, 'organization', f.org, ['project']))).toEqual({ support: 480, [f.rootA.id]: 10, [f.teamA.id]: 60 });
  expect(hours(f.exec, 'organization', f.o2)).toEqual({ error: 'DomainException', code: 403 });
  expect(minutes(hours(f.exec, 'project', f.rootB.id))).toBe(0);
  expect(minutes(hours(f.exec, 'team', f.teamB.id))).toBe(0);
  // Executive with ticket_scope 'own' never sees support hours wider than that scope.
  expect(minutes(hours(f.execOwn, 'organization', f.org))).toBe(70);
  // Strict inputs: an unknown level or a period key that would widen the filter is refused.
  expect(hours(admin, 'area', f.rootA.id).error).toBe('InvalidArgumentException');
  expect(hours(admin, 'team', f.teamA.id, [], { project_ids: [f.teamB.id] }).error).toBe('InvalidArgumentException');
});

test('@f03-t11 hours UI: team panel, root rollup and company overview match the service', async ({ page }) => {
  const f = world(), crew = F.actors();
  const range = '&period_start=2026-11-01&period_end=2026-11-30';
  const open = async (person, url) => {
    await page.context().clearCookies();
    await page.context().addCookies((await (await crew.as(person)).r.storageState()).cookies);
    await page.goto(url);
  };
  try {
    // Team panel: front breakdown includes card-only work; the restricted front only for its members.
    await open(f.front, F.boardUrl(f.teamA.id) + range);
    const team = page.locator('[data-project-period]');
    await expect(team.locator('[data-period-total]')).toHaveText('140');
    await expect(team.locator('[data-period-front]').filter({ hasText: 'Secret' }).locator('[data-minutes]')).toHaveText('80');
    await expect(team.locator('[data-period-front]').filter({ hasText: /Sem frente|No workstream/ }).locator('[data-minutes]')).toHaveText('60');
    await expect(team).toContainText('Os totais incluem apenas as horas que você pode acessar.');
    await expect(team.locator('[data-period-team]')).toHaveCount(0);
    // Root rollup for the root manager: own activities + each visible team, restricted front excluded.
    await open(f.lead, F.boardUrl(f.rootA.id) + range);
    const rollup = page.locator('[data-period-rollup]');
    await expect(rollup).toHaveAttribute('data-period-rollup', '70');
    await expect(rollup.locator('[data-period-team="' + f.rootA.id + '"] [data-minutes]')).toHaveText('10');
    await expect(rollup.locator('[data-period-team="' + f.teamA.id + '"] [data-minutes]')).toHaveText('60');
    expect(hours(f.lead, 'project', f.rootA.id).minutes).toBe(70);
    // Company overview hours: executive (grant ∩ membership) and admin; values equal the service output.
    // session(undefined) is the admin.
    for (const [person, reader, expected] of [[f.exec, f.exec, { total: 550, support: 480, team: 60 }],
      [undefined, { id: f.adminId }, { total: 630, support: 480, team: 140 }]]) {
      await open(person, '/index.php?page=projects&organization_id=' + f.org + range);
      const hoursBox = page.locator('[data-overview-hours]');
      await expect(hoursBox).toHaveAttribute('data-overview-hours', String(expected.total));
      await expect(hoursBox.locator('[data-overview-hours-support]')).toHaveText(String(expected.support));
      await expect(hoursBox.locator('[data-overview-hours-project="' + f.teamA.id + '"]')).toHaveText(String(expected.team));
      await expect(hoursBox).not.toContainText(f.name + ' TeamB');
      expect(hours(reader, 'organization', f.org).minutes).toBe(expected.total);
    }
    // Root manager without a grant: no company hours; a foreign company shows nothing for the executive.
    await open(f.lead, '/index.php?page=projects&organization_id=' + f.org + range);
    await expect(page.locator('[data-company-overview]')).toBeVisible();
    await expect(page.locator('[data-overview-hours]')).toHaveCount(0);
    await open(f.exec, '/index.php?page=projects&organization_id=' + f.o2 + range);
    await expect(page.locator('[data-overview-hours]')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(f.name + ' RootB');
  } finally { await crew.dispose(); }
});
