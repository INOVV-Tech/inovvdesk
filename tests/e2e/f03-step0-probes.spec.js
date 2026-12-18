// F03-T01 step-0 probes. Each test records the baseline behavior of one plan §4 item (V1-V5).
// V1 is flipped to the I-ORG behavior by F03-T03 and V4 to the contributor gate by F03-T04.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, enabled, activation, scalar, count, sql, dbQuery, php, boot, actors, language, internalTicket, ticketApi, status, divergentChildren, boardUrl, organization } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

test('V1 org propagation: root NULL->X, child self-assignment, admin activate X->Y', async () => {
  const f = fixture();
  const lead = f.user();
  const other = organization(f.name + ' Other');
  dbQuery(`UPDATE users SET permissions=JSON_SET(permissions,'$.organization_ids',JSON_ARRAY(${f.org},${other})) WHERE id IN (${f.manager.id},${lead.id})`);
  language([f.manager, lead]);
  const admin = await crew.as();
  const manager = await crew.as(f.manager);
  const teamLead = await crew.as(lead);

  // (a) root without company gets one later; the team created before follows it (T03).
  await enabled(f, admin, f.b);
  expect((await manager.form(f.b.id, 'subproject', { name: f.name + ' TB', manager_id: String(lead.id) })).status()).toBe(303);
  const childB = Number(scalar('SELECT id FROM project_boards WHERE parent_board_id=' + f.b.id));
  expect((await manager.form(f.b.id, 'settings', { objective: '', organization_id: String(f.org) })).status()).toBe(303);
  expect(Number(scalar('SELECT organization_id FROM project_boards WHERE id=' + childB))).toBe(f.org);
  expect(divergentChildren([f.b.id])).toBe(0);

  // (b) a team manager cannot set a company on the team that differs from the root (T03: 409).
  expect((await teamLead.form(childB, 'settings', { objective: '', organization_id: String(other) })).status()).toBe(409);
  expect(Number(scalar('SELECT organization_id FROM project_boards WHERE id=' + childB))).toBe(f.org);
  expect(divergentChildren([f.b.id])).toBe(0);

  // (c) admin re-activation cannot move a root with teams to another company (T03: 409).
  await enabled(f, admin, f.a);
  expect((await manager.form(f.a.id, 'subproject', { name: f.name + ' TA', manager_id: String(lead.id) })).status()).toBe(303);
  expect(divergentChildren([f.a.id])).toBe(0);
  const move = await admin.form(f.a.id, 'activate', { ...activation(f, f.a), organization_id: String(other) });
  expect(move.status()).toBe(409);
  expect(Number(scalar('SELECT organization_id FROM project_boards WHERE id=' + f.a.id))).toBe(f.org);
  expect(divergentChildren([f.a.id])).toBe(0);
});

test('V2 aggregate gates: org/users admin sections and report adjustments are admin-only', async () => {
  const f = fixture();
  language([f.agent]);
  const agent = await crew.as(f.agent);
  expect(await status(agent, '/index.php?page=admin&section=organizations')).toBe(302);
  expect(await status(agent, '/index.php?page=admin&section=users')).toBe(302);
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.ticket_scope','all') WHERE id=" + f.agent.id);
  const ticket = F.supportTicket(f, f.org);
  const entry = F.insert(`INSERT INTO ticket_time_entries (ticket_id,user_id,started_at,ended_at,duration_minutes,is_manual,is_billable,billable_rate)
    VALUES (${ticket},${f.agent.id},NOW(),NOW(),15,1,1,10)`);
  const before = scalar('SELECT CONCAT_WS("|",is_billable,billable_rate,duration_minutes) FROM ticket_time_entries WHERE id=' + entry);
  for (const fields of [{ delete_entry: '1', entry_id: String(entry) }, { set_billable: '1', entry_id: String(entry), is_billable: '0' },
    { adjust_billable_entry: '1', entry_id: String(entry), billable_rate: '99' }]) {
    const r = await agent.r.post('/index.php?page=admin&section=reports', { form: { csrf_token: agent.csrf, ...fields }, maxRedirects: 0 });
    expect(r.status()).toBeLessThan(500);
  }
  expect(count('ticket_time_entries WHERE id=' + entry)).toBe(1);
  expect(scalar('SELECT CONCAT_WS("|",is_billable,billable_rate,duration_minutes) FROM ticket_time_entries WHERE id=' + entry)).toBe(before);
});

test('V3 company-access auto-membership: compact JSON joins, whitespace JSON fails closed', async () => {
  const f = fixture();
  const compact = f.user('agent', true);
  const spaced = f.user('agent', false);
  dbQuery(`UPDATE users SET permissions=${sql('{"can_view_all_company_projects": true, "organization_ids": [' + f.org + ']}')} WHERE id=${spaced.id}`);
  const board = Number(php(boot + 'echo project_board_create(' + JSON.stringify(f.name + ' V3') + ', null, "#0a84ff", ' + f.adminId + ', "blank", ' + f.org + ');').trim());
  expect(count(`project_board_members WHERE board_id=${board} AND user_id=${compact.id}`)).toBe(1);
  expect(count(`project_board_members WHERE board_id=${board} AND user_id=${spaced.id}`)).toBe(0);
});

test('V4 internal-ticket writes no longer follow read access (root manager on team, viewer, company access)', async () => {
  const f = fixture();
  const lead = f.user();
  language([f.manager, f.viewer, f.agent, lead]);
  const admin = await crew.as();
  await enabled(f, admin, f.a);
  const manager = await crew.as(f.manager);
  expect((await manager.form(f.a.id, 'subproject', { name: f.name + ' Team', manager_id: String(lead.id) })).status()).toBe(303);
  const child = Number(scalar('SELECT id FROM project_boards WHERE parent_board_id=' + f.a.id));
  const childBoard = { id: child, open: Number(scalar('SELECT MIN(id) FROM project_lists WHERE board_id=' + child)) };
  const teamTicket = internalTicket(f, childBoard, F.card(f, childBoard, 'Team card'));
  const rootTicket = internalTicket(f, f.a, F.card(f, f.a, 'Root card'));
  php(boot + 'project_board_sync_company_memberships(' + f.agent.id + ',[' + f.org + ']);');
  dbQuery("UPDATE project_board_members SET project_role='viewer' WHERE board_id=" + f.a.id + ' AND user_id=' + f.agent.id);

  const writes = [[manager, teamTicket], [await crew.as(f.viewer), rootTicket], [await crew.as(f.agent), rootTicket]];
  for (const [s, ticket] of writes) {
    const r = await ticketApi(s, 'quick-subject', { ticket_id: String(ticket), title: f.name + ' edited ' + s.csrf.slice(0, 6) });
    expect(r.status(), await r.text()).toBe(403); // T04: read access no longer grants writes
  }
  expect(scalar('SELECT title FROM tickets WHERE id=' + teamTicket)).not.toContain(' edited ');
  expect(scalar('SELECT title FROM tickets WHERE id=' + rootTicket)).not.toContain(' edited ');
});

test('V5 company access survives revocation of the flag (stale membership)', async () => {
  const f = fixture();
  const company = f.user('agent', true);
  language([company]);
  const board = Number(php(boot + 'echo project_board_create(' + JSON.stringify(f.name + ' V5') + ', null, "#0a84ff", ' + f.adminId + ', "blank", ' + f.org + ');').trim());
  const s = await crew.as(company);
  expect(await status(s, boardUrl(board))).toBe(200);
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.can_view_all_company_projects',false) WHERE id=" + company.id);
  expect(await status(s, boardUrl(board))).toBe(200);
});
