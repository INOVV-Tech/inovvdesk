// F03-T03: a team always belongs to the company of its root (I-ORG).
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, enabled, activation, scalar, count, dbQuery, phpAs, actors, language, divergentChildren, organization, root, team, insert, sql } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

const org = id => scalar('SELECT IFNULL(organization_id,0) FROM project_boards WHERE id=' + id);
const snapshot = ids => scalar('SELECT GROUP_CONCAT(CONCAT_WS(":",id,IFNULL(organization_id,0),manager_id) ORDER BY id) FROM project_boards WHERE id IN (' + ids.join(',') + ')');

async function setup() {
  const f = fixture();
  const lead = f.user();
  f.other = organization(f.name + ' Other');
  dbQuery(`UPDATE users SET permissions=JSON_SET(permissions,'$.organization_ids',JSON_ARRAY(${f.org},${f.other})) WHERE id IN (${f.manager.id},${lead.id})`);
  language([f.manager, lead]);
  f.admin = await crew.as();
  f.mgr = await crew.as(f.manager);
  f.lead = lead;
  f.teamLead = await crew.as(lead);
  return f;
}
async function child(f, board) {
  expect((await f.mgr.form(board.id, 'subproject', { name: f.name + ' T' + board.id, manager_id: String(f.lead.id) })).status()).toBe(303);
  return Number(scalar('SELECT id FROM project_boards WHERE parent_board_id=' + board.id));
}

test('root NULL->X cascades to its teams; a team cannot diverge from its root', async () => {
  const f = await setup();
  await enabled(f, f.admin, f.b);
  const team1 = await child(f, f.b);
  expect(org(team1)).toBe('0');
  // A team cannot take a company while its root has none.
  let before = snapshot([f.b.id, team1]);
  expect((await f.teamLead.form(team1, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(409);
  expect(snapshot([f.b.id, team1])).toBe(before);

  expect((await f.mgr.form(f.b.id, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(303);
  expect(org(f.b.id)).toBe(String(f.org));
  expect(org(team1)).toBe(String(f.org));
  expect(divergentChildren([f.b.id])).toBe(0);

  before = snapshot([f.b.id, team1]);
  expect((await f.teamLead.form(team1, 'settings', { objective: '', organization_id: String(f.other) })).status()).toBe(409);
  expect((await f.mgr.form(f.b.id, 'settings', { objective: '', organization_id: String(f.other) })).status()).toBe(409);
  expect(snapshot([f.b.id, team1])).toBe(before);
  // Same company on the team is accepted and changes nothing.
  expect((await f.teamLead.form(team1, 'settings', { objective: 'ok', organization_id: String(f.org) })).status()).toBe(303);
  expect(divergentChildren([f.b.id])).toBe(0);
});

test('root NULL->X is refused while a legacy team already has another company', async () => {
  const f = await setup();
  await enabled(f, f.admin, f.b);
  const team1 = await child(f, f.b);
  dbQuery('UPDATE project_boards SET organization_id=' + f.other + ' WHERE id=' + team1);
  const before = snapshot([f.b.id, team1]);
  expect((await f.mgr.form(f.b.id, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(409);
  expect((await f.admin.form(f.b.id, 'activate', { ...activation(f, f.b), organization_id: String(f.org) })).status()).toBe(409);
  expect(snapshot([f.b.id, team1])).toBe(before);
});

test('admin activation cannot move a project to another company; NULL->X cascades', async () => {
  const f = await setup();
  await enabled(f, f.admin, f.a);
  const team1 = await child(f, f.a);
  expect(org(team1)).toBe(String(f.org));
  const before = snapshot([f.a.id, team1]);
  for (const company of [String(f.other), '0']) {
    expect((await f.admin.form(f.a.id, 'activate', { ...activation(f, f.a), organization_id: company })).status()).toBe(409);
  }
  expect((await f.admin.form(team1, 'activate', { ...activation(f, f.a), final_list_id: scalar('SELECT MIN(id) FROM project_lists WHERE board_id=' + team1), organization_id: String(f.other) })).status()).toBe(409);
  expect(snapshot([f.a.id, team1])).toBe(before);
  // Re-activation with the same company still works.
  expect((await f.admin.form(f.a.id, 'activate', activation(f, f.a))).status()).toBe(303);

  await enabled(f, f.admin, f.b);
  const team2 = await child(f, f.b);
  expect((await f.admin.form(f.b.id, 'activate', { ...activation(f, f.b), organization_id: String(f.other) })).status()).toBe(303);
  expect(org(team2)).toBe(String(f.other));
  expect(divergentChildren([f.a.id, f.b.id])).toBe(0);
});

test('repair fills NULL teams from the root and reports conflicts without fixing them', async () => {
  const f = fixture();
  const other = organization(f.name + ' Other');
  const fill = root(f, ' R1', f.org), nullRoot = root(f, ' R2', 0), clash = root(f, ' R3', f.org);
  const c1 = team(f, fill, ' C1'), c2 = team(f, nullRoot, ' C2'), c3 = team(f, clash, ' C3');
  dbQuery(`UPDATE project_boards SET organization_id=NULL WHERE id=${c1.id}`);
  dbQuery(`UPDATE project_boards SET organization_id=${other} WHERE id IN (${c2.id},${c3.id})`);
  const first = phpAs(0, 'echo json_encode(project_hierarchy_org_repair());');
  expect(first.fixed).toBeGreaterThanOrEqual(1);
  expect(org(c1.id)).toBe(String(f.org));
  expect(first.conflicts).toEqual(expect.arrayContaining([c2.id, c3.id]));
  expect([org(c2.id), org(c3.id)]).toEqual([String(other), String(other)]);
  const second = phpAs(0, 'echo json_encode(project_hierarchy_org_repair());');
  expect(second.fixed).toBe(0);
  expect(second.conflicts).toEqual(expect.arrayContaining([c2.id, c3.id]));
});
