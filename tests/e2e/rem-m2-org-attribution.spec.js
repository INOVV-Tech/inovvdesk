// R01/M2: a root NULL->X company assignment is refused while the project or any team has recorded time.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, enabled, activation, scalar, dbQuery, phpAs, actors, language, organization, root, team, card, internalTicket, insert, sql } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => F.resetPilotData());

const org = id => scalar('SELECT IFNULL(organization_id,0) FROM project_boards WHERE id=' + id);
const entries = ids => scalar('SELECT IFNULL(GROUP_CONCAT(CONCAT_WS(":",id,ticket_id,project_id,project_card_id,duration_minutes,billable_rate,audience) ORDER BY id),"") FROM ticket_time_entries WHERE project_id IN (' + ids.join(',') + ')');
const snapshot = ids => scalar('SELECT GROUP_CONCAT(CONCAT_WS(":",id,IFNULL(organization_id,0)) ORDER BY id) FROM project_boards WHERE id IN (' + ids.join(',') + ')');
function entry(f, board, cardId, ticketId = null) {
  return insert('INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,ended_at,duration_minutes,is_manual,audience,project_card_id,project_id,billable_rate) VALUES ('
    + [ticketId || 'NULL', f.adminId, "'2026-11-24 09:00:00'", "'2026-11-24 09:30:00'", 30, 1, "'project_internal'", cardId, board.id, 12.5].join(',') + ')');
}
async function setup() {
  const f = fixture();
  language([f.manager]);
  dbQuery(`UPDATE users SET permissions=JSON_SET(permissions,'$.organization_ids',JSON_ARRAY(${f.org})) WHERE id=${f.manager.id}`);
  f.admin = await crew.as();
  f.mgr = await crew.as(f.manager);
  return f;
}
async function refused(f, ids) {
  const before = [snapshot(ids), entries(ids)];
  const target = ids[0];
  const settings = await f.mgr.form(target, 'settings', { objective: '', organization_id: String(f.org) });
  expect(settings.status()).toBe(409);
  expect(await settings.text()).toMatch(/politica|política|policy/i);
  expect((await f.admin.form(target, 'activate', { ...activation(f, { id: target, done: scalar('SELECT MIN(id) FROM project_lists WHERE board_id=' + target) }), organization_id: String(f.org) })).status()).toBe(409);
  expect([snapshot(ids), entries(ids)]).toEqual(before);
}

test('root card-only time (archived card) blocks assignment through settings and activate; data untouched', async () => {
  const f = await setup();
  const r = root(f, ' R', 0, { manager: [f.manager] });
  const c = card(f, r, 'C');
  dbQuery('UPDATE project_cards SET is_archived=1 WHERE id=' + c);
  expect(entry(f, r, c)).toBeGreaterThan(0);
  await refused(f, [r.id]);
  expect(org(r.id)).toBe('0');
});

test('ticketed project time on the root blocks assignment', async () => {
  const f = await setup();
  const r = root(f, ' R', 0, { manager: [f.manager] });
  const c = card(f, r, 'C');
  entry(f, r, c, internalTicket(f, r, c));
  await refused(f, [r.id]);
});

test('time on a team blocks assignment of its clean root; the team stays without company', async () => {
  const f = await setup();
  const r = root(f, ' R', 0, { manager: [f.manager] });
  const t = team(f, r, ' T');
  entry(f, t, card(f, t, 'C'));
  await refused(f, [r.id, t.id]);
});

test('API board save cannot assign a company to an existing project', async () => {
  const f = await setup();
  const r = root(f, ' R', 0, { manager: [f.manager] });
  entry(f, r, card(f, r, 'C'));
  const before = snapshot([r.id]);
  await f.admin.post('project-board-save', { id: r.id, name: f.name + ' renamed', organization_id: f.org });
  expect(snapshot([r.id])).toBe(before);
});

test('a clean root is still assigned once, cascades, and new teams inherit', async () => {
  const f = await setup();
  const r = root(f, ' R', 0, { manager: [f.manager] });
  const t = team(f, r, ' T');
  expect((await f.mgr.form(r.id, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(303);
  expect([org(r.id), org(t.id)]).toEqual([String(f.org), String(f.org)]);
});

test('org repair leaves a NULL team with recorded time unchanged and reports it', async () => {
  const f = fixture();
  const r = root(f, ' R', f.org);
  const clean = team(f, r, ' C1'), timed = team(f, r, ' C2');
  dbQuery(`UPDATE project_boards SET organization_id=NULL WHERE id IN (${clean.id},${timed.id})`);
  entry(f, timed, card(f, timed, 'C'));
  const before = entries([timed.id]);
  const out = phpAs(0, 'echo json_encode(project_hierarchy_org_repair());');
  expect(org(clean.id)).toBe(String(f.org));
  expect(org(timed.id)).toBe('0');
  expect(out.conflicts).toContain(timed.id);
  expect(entries([timed.id])).toBe(before);
});

test('R03-1: a legacy NULL-company team with recorded time cannot be assigned the root company', async () => {
  const f = await setup();
  const r = root(f, ' R', f.org);
  const t = team(f, r, ' T');
  dbQuery(`UPDATE project_boards SET organization_id=NULL WHERE id=${t.id}`);
  entry(f, t, card(f, t, 'C'));
  const before = [snapshot([r.id, t.id]), entries([r.id, t.id])];
  expect((await f.admin.form(t.id, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(409);
  expect((await f.admin.form(t.id, 'activate', { ...activation(f, { id: t.id, done: scalar('SELECT MIN(id) FROM project_lists WHERE board_id=' + t.id) }), organization_id: String(f.org) })).status()).toBe(409);
  expect([snapshot([r.id, t.id]), entries([r.id, t.id])]).toEqual(before);
  expect(org(t.id)).toBe('0');
});
