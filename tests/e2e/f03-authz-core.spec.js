// F03-T04: reading a project board never implies writing its project_internal tickets (D03, finding F-4).
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, enabled, scalar, count, dbQuery, php, boot, phpAs, actors, language, team, card, internalTicket, supportTicket, ticketApi, restrictedFront } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

async function world() {
  const f = fixture();
  f.lead = f.user();
  f.member = f.user();
  f.plain = f.user();
  f.company = f.user('agent', true);
  f.outsider = f.user();
  language([f.manager, f.viewer, f.agent, f.lead, f.member, f.plain, f.company, f.outsider]);
  f.admin = await crew.as();
  await enabled(f, f.admin, f.a); // manager=manager, viewer=viewer, agent=contributor
  f.team = team(f, f.a, ' Team', { manager: [f.lead], contributor: [f.member, f.plain] });
  f.teamTicket = internalTicket(f, f.team, card(f, f.team, ' Team card'));
  f.rootTicket = internalTicket(f, f.a, card(f, f.a, ' Root card'));
  f.secret = restrictedFront(f.team, f.name + ' Secret', [f.member]);
  f.secretTicket = internalTicket(f, f.team, card(f, f.team, ' Secret card', f.secret), f.secret);
  return f;
}

test('access source and roles per actor', async () => {
  const f = await world();
  const source = (user, board) => phpAs(user.id, `echo json_encode([project_board_access_source(project_board_get(${board}), current_user()), project_workspace_role(project_board_get(${board}), current_user()), project_can_manage_board(project_board_get(${board}), current_user())]);`);
  expect(source({ id: f.adminId }, f.team.id)).toEqual(['admin', 'manager', true]);
  expect(source(f.lead, f.team.id)).toEqual(['member', 'manager', true]);
  expect(source(f.member, f.team.id)).toEqual(['member', 'contributor', false]);
  expect(source(f.manager, f.team.id)).toEqual(['root_manager', 'viewer', false]);
  expect(source(f.company, f.a.id)).toEqual(['company', 'viewer', false]);
  expect(source(f.company, f.team.id)).toEqual([null, null, false]);
  expect(source(f.outsider, f.a.id)).toEqual([null, null, false]);
  // Legacy (pilot off) boards keep manager rights for members and company access.
  dbQuery('UPDATE project_boards SET workspace_enabled=0 WHERE id=' + f.b.id + ';INSERT INTO project_board_members (board_id,user_id) VALUES (' + f.b.id + ',' + f.outsider.id + ')');
  expect(source(f.outsider, f.b.id)).toEqual(['member', 'manager', true]);
});

test('project_internal ticket writes require contributor or manager on a readable front', async () => {
  const f = await world();
  const cases = [
    [f.manager, f.teamTicket, 403], [f.viewer, f.rootTicket, 403], [f.company, f.rootTicket, 403],
    [f.agent, f.rootTicket, 200], [f.manager, f.rootTicket, 200], [f.lead, f.teamTicket, 200],
    [f.member, f.teamTicket, 200], [f.member, f.secretTicket, 200], [f.lead, f.secretTicket, 200], [f.plain, f.secretTicket, 403], [f.plain, f.teamTicket, 200], [null, f.teamTicket, 200],
  ];
  for (const [person, ticket, expected] of cases) {
    const s = await crew.as(person || undefined);
    const title = f.name + ' t' + ticket + ' by ' + (person ? person.id : 'admin');
    const r = await ticketApi(s, 'quick-subject', { ticket_id: String(ticket), title });
    expect(r.status(), (person ? person.email : 'admin') + ' on ' + ticket).toBe(expected);
    expect(scalar('SELECT title FROM tickets WHERE id=' + ticket) === title).toBe(expected === 200);
  }
  // Form paths gated by can_edit_ticket: participants and ticket edit.
  const viewer = await crew.as(f.viewer);
  const page = '/index.php?page=ticket&id=' + f.rootTicket;
  await viewer.r.post(page, { form: { csrf_token: viewer.csrf, add_participant: '1', participant_user_id: String(f.agent.id) }, maxRedirects: 0 });
  expect(count('ticket_participants WHERE ticket_id=' + f.rootTicket)).toBe(0);
  const title = scalar('SELECT title FROM tickets WHERE id=' + f.rootTicket);
  await viewer.r.post(page, { form: { csrf_token: viewer.csrf, update_ticket: '1', edit_title: 'viewer edit', edit_description: 'x' }, maxRedirects: 0 });
  expect(scalar('SELECT title FROM tickets WHERE id=' + f.rootTicket)).toBe(title);
  const contributor = await crew.as(f.agent);
  await contributor.r.post(page, { form: { csrf_token: contributor.csrf, add_participant: '1', participant_user_id: String(f.manager.id) }, maxRedirects: 0 });
  expect(count('ticket_participants WHERE ticket_id=' + f.rootTicket)).toBe(1);
  // Readers still read.
  expect((await viewer.r.get(page, { maxRedirects: 0 })).status()).toBe(200);
});

test('support ticket edit path is unchanged', async () => {
  const f = await world();
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.ticket_scope','all') WHERE id=" + f.viewer.id);
  const ticket = supportTicket(f, f.org);
  const r = await ticketApi(await crew.as(f.viewer), 'quick-subject', { ticket_id: String(ticket), title: f.name + ' support edit' });
  expect(r.status()).toBe(200);
  expect(phpAs(f.outsider.id, `echo json_encode(can_edit_ticket(get_ticket(${ticket}), current_user()));`)).toBe(false);
});
