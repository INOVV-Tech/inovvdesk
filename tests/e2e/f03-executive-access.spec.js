// F03-T05: authorized executive = organization grant ∩ current membership; read-only; never cross-org.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, boardUrl, api, scalar, count, dbQuery, phpAs, actors, language, organization, agent, root, team, card, restrictedFront, internalTicket, ticketApi, status, sql } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

const grant = (org, user, on = true) => phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1");
  echo json_encode(project_set_executive_access(${org}, ${user.id}, ${on ? 'true' : 'false'}, $admin));`);
const ids = (user, code) => phpAs(user.id, code);

function world() {
  const f = fixture();
  f.o2 = organization(f.name + ' O2');
  f.lead1 = agent(f, [f.org]); f.lead2 = agent(f, [f.o2]); f.front1 = agent(f, [f.org]);
  f.exec = agent(f, [f.org]);
  f.rootA = root(f, ' RootA', f.org, { manager: [f.lead1] });
  f.teamA = team(f, f.rootA, ' TeamA', { manager: [f.lead1] });
  f.rootB = root(f, ' RootB', f.o2, { manager: [f.lead2] });
  f.teamB = team(f, f.rootB, ' TeamB', { manager: [f.lead2] });
  f.secret = restrictedFront(f.teamA, f.name + ' Secret', [f.front1]);
  f.cardA = card(f, f.teamA, ' Shared card');
  f.cardSecret = card(f, f.teamA, ' Secret card', f.secret);
  f.cardB = card(f, f.teamB, ' Other company card');
  f.ticketA = internalTicket(f, f.rootA, card(f, f.rootA, ' Root card'));
  f.ticketSecret = internalTicket(f, f.teamA, f.cardSecret, f.secret);
  f.ticketB = internalTicket(f, f.rootB, card(f, f.rootB, ' RootB card'));
  language([f.lead1, f.lead2, f.front1, f.exec]);
  return f;
}

test('grant validation and effective organizations', async () => {
  const f = world();
  expect(grant(f.org, f.exec)).toBe(true);
  expect(ids(f.exec, 'echo json_encode(project_executive_organization_ids(current_user()));')).toEqual([f.org]);
  // Not a member of O2, a client and an admin: refused.
  for (const [org, user] of [[f.o2, f.exec], [f.org, f.user('user')], [f.org, f.user('admin')]]) {
    expect(() => grant(org, user)).toThrow(/InvalidArgumentException/);
  }
  // Rows written outside the API never widen access: role user, or a grant without membership.
  const client = f.user('user');
  const outsider = agent(f, [f.o2]);
  F.dbQuery(`INSERT INTO organization_executive_access (organization_id,user_id) VALUES (${f.org},${client.id}),(${f.org},${outsider.id})`);
  expect(ids(client, 'echo json_encode(project_executive_organization_ids(current_user()));')).toEqual([]);
  expect(ids(outsider, 'echo json_encode(project_executive_organization_ids(current_user()));')).toEqual([]);
  const s = await crew.as(outsider);
  expect(await status(s, boardUrl(f.rootA.id))).toBe(302);
  expect(phpAs(f.exec.id, `echo json_encode([project_can_view_organization_overview(${f.org}), project_can_view_organization_overview(${f.o2})]);`)).toEqual([true, false]);
});

test('executive reads every board of the authorized company and nothing of another', async () => {
  const f = world();
  grant(f.org, f.exec);
  const s = await crew.as(f.exec);
  const grid = await (await s.r.get('/index.php?page=projects')).text();
  // The grid lists roots; visible teams are counted on their root card.
  expect(grid).toContain('data-project-board-id="' + f.rootA.id + '"');
  expect(grid.slice(grid.indexOf('data-project-board-id="' + f.rootA.id + '"'))).toMatch(/Equipes \(1\)/);
  for (const name of [' RootB', ' TeamB']) expect(grid).not.toContain(f.name + name);
  for (const b of [f.rootA, f.teamA]) expect(await status(s, boardUrl(b.id))).toBe(200);
  for (const b of [f.rootB, f.teamB]) expect(await status(s, boardUrl(b.id))).toBe(302);
  const search = await (await s.r.get(api('global-search') + '&q=' + encodeURIComponent(f.name))).text();
  expect(search).toContain('RootA');
  expect(search).toContain('Shared card');
  for (const hidden of ['RootB', 'TeamB', 'Other company card', 'Secret card']) expect(search).not.toContain(hidden);
  expect((await s.detail(f.cardA)).status()).toBe(200);
  for (const id of [f.cardSecret, f.cardB]) expect((await s.detail(id)).status()).toBe(404);
  expect(await status(s, '/index.php?page=ticket&id=' + f.ticketA)).toBe(200);
  for (const id of [f.ticketSecret, f.ticketB]) expect(await status(s, '/index.php?page=ticket&id=' + id)).toBe(302);
  // PHP and SQL scope agree on every board of both companies.
  const all = [f.rootA, f.teamA, f.rootB, f.teamB].map(b => b.id);
  const parity = phpAs(f.exec.id, `$u=current_user(); $sql=array_map('intval',array_column(project_boards_list(true,$u),'id'));
    $php=[]; foreach([${all}] as $id){ if(project_can_view_board(project_board_get($id),$u)) $php[]=$id; }
    echo json_encode([array_values(array_intersect($sql,[${all}])), $php]);`);
  expect(parity[0].sort()).toEqual(parity[1].sort());
  expect(parity[1].sort()).toEqual([f.rootA.id, f.teamA.id].sort());
  // Explicit front membership still opens the restricted front.
  F.dbQuery(`INSERT INTO project_front_members (front_id,user_id) VALUES (${f.secret},${f.exec.id})`);
  expect((await s.detail(f.cardSecret)).status()).toBe(200);
});

test('executive is read-only on boards, cards and internal tickets', async () => {
  const f = world();
  grant(f.org, f.exec);
  const legacy = root(f, ' Legacy', f.org);
  F.dbQuery('UPDATE project_boards SET workspace_enabled=0 WHERE id=' + legacy.id);
  const legacyCard = card(f, legacy, ' Legacy card');
  const s = await crew.as(f.exec);
  for (const [action, fields] of [['settings', { objective: 'x' }], ['subproject', { name: 'X', manager_id: String(f.exec.id) }],
    ['block', { card_id: String(f.cardA), reason: 'x', next_actor: 'x' }], ['final-list', { final_list_id: String(f.teamA.done) }],
    ['role', { user_id: String(f.exec.id), role: 'manager' }], ['delivery', { name: 'x', due_date: '2027-01-03', owner_id: String(f.exec.id) }]]) {
    expect((await s.form(f.teamA.id, action, fields)).status(), action).toBe(403);
  }
  expect((await s.post('project-card-move', { card_id: f.cardA, to_list_id: f.teamA.open, order: [f.cardA] })).status()).toBe(403);
  expect((await s.post('project-card-save', { id: legacyCard, board_id: legacy.id, list_id: legacy.open, title: 'x' })).status()).toBe(403);
  expect((await s.post('project-list-save', { board_id: legacy.id, name: 'x' })).status()).toBe(403);
  expect((await s.post('project-board-member-add', { board_id: f.teamA.id, user_id: f.exec.id })).status()).toBe(403);
  expect((await ticketApi(s, 'quick-subject', { ticket_id: String(f.ticketA), title: 'exec' })).status()).toBe(403);
  expect(phpAs(f.exec.id, `echo json_encode([project_workspace_role(project_board_get(${legacy.id})), project_workspace_role(project_board_get(${f.teamA.id})), project_board_access_source(project_board_get(${f.teamA.id}), current_user())]);`))
    .toEqual(['viewer', 'viewer', 'executive']);
  expect(count('project_cards WHERE board_id=' + f.teamA.id + ' AND list_id=' + f.teamA.done)).toBe(0);
});

test('revocation by membership or grant applies on the next request; users.php save keeps the grant', async () => {
  const f = world();
  grant(f.org, f.exec);
  const s = await crew.as(f.exec);
  expect(await status(s, boardUrl(f.rootA.id))).toBe(200);
  // Admin saves the user through the frozen users page: the grant row is untouched.
  const admin = await crew.as();
  const saved = await admin.r.post('/index.php?page=admin&section=users', { maxRedirects: 0, form: { csrf_token: admin.csrf, update_user: '1',
    id: String(f.exec.id), email: f.exec.email, first_name: 'Exec', last_name: 'Utive', role: 'agent', is_active: '1',
    organization_id: String(f.org), 'organization_membership_ids[]': String(f.org), language: 'pt', ticket_scope: 'own' } });
  expect(saved.status()).toBe(302);
  expect(count(`organization_executive_access WHERE organization_id=${f.org} AND user_id=${f.exec.id}`)).toBe(1);
  expect(await status(s, boardUrl(f.teamA.id))).toBe(200);
  // Membership removed → no access, grant row kept but inert.
  F.dbQuery(`UPDATE users SET organization_id=${f.o2}, permissions=JSON_SET(permissions,'$.organization_ids',JSON_ARRAY(${f.o2})) WHERE id=${f.exec.id}`);
  expect(await status(s, boardUrl(f.rootA.id))).toBe(302);
  F.dbQuery(`UPDATE users SET organization_id=${f.org}, permissions=JSON_SET(permissions,'$.organization_ids',JSON_ARRAY(${f.org})) WHERE id=${f.exec.id}`);
  expect(await status(s, boardUrl(f.rootA.id))).toBe(200);
  expect(grant(f.org, f.exec, false)).toBe(true);
  expect(await status(s, boardUrl(f.rootA.id))).toBe(302);
});

test('admin toggles executive access from the organizations page', async () => {
  const f = world();
  const admin = await crew.as();
  const page = '/index.php?page=admin&section=organizations';
  const html = await (await admin.r.get(page)).text();
  expect(html).toContain('data-executive-access="' + f.exec.id + '"');
  const post = fields => admin.r.post(page, { maxRedirects: 0, form: { csrf_token: admin.csrf, executive_access: '1', org_id: String(f.org), ...fields } });
  expect((await post({ user_id: String(f.exec.id), grant: '1' })).status()).toBe(302);
  expect(count(`organization_executive_access WHERE organization_id=${f.org} AND user_id=${f.exec.id}`)).toBe(1);
  expect((await post({ user_id: String(f.lead2.id), grant: '1' })).status()).toBe(302);
  expect(count(`organization_executive_access WHERE user_id=${f.lead2.id}`)).toBe(0);
  expect((await post({ user_id: String(f.exec.id), grant: '0' })).status()).toBe(302);
  expect(count(`organization_executive_access WHERE user_id=${f.exec.id}`)).toBe(0);
  // Agents cannot reach the admin page.
  const exec = await crew.as(f.exec);
  await exec.r.post(page, { maxRedirects: 0, form: { csrf_token: exec.csrf, executive_access: '1', org_id: String(f.org), user_id: String(f.exec.id), grant: '1' } });
  expect(count(`organization_executive_access WHERE user_id=${f.exec.id}`)).toBe(0);
});

test('hierarchy expansion returns exactly the boards each profile can open', async () => {
  const f = world();
  grant(f.org, f.exec);
  const all = [f.a.id, f.b.id, f.rootA.id, f.teamA.id, f.rootB.id, f.teamB.id];
  const shape = { team: [f.teamA.id], project: [f.rootA.id, f.teamA.id], organization: [f.a.id, f.rootA.id, f.teamA.id] };
  for (const person of [f.exec, f.lead1, f.lead2, f.front1, f.manager]) {
    const s = await crew.as(person);
    const open = [];
    for (const id of all) if (await status(s, boardUrl(id)) === 200) open.push(id);
    const expand = (level, id) => phpAs(person.id, `echo json_encode(project_hierarchy_board_ids(current_user(), '${level}', ${id}, false));`).sort();
    expect(expand('team', f.teamA.id)).toEqual(shape.team.filter(id => open.includes(id)).sort());
    expect(expand('project', f.rootA.id)).toEqual(shape.project.filter(id => open.includes(id)).sort());
    expect(expand('project', f.teamA.id)).toEqual(shape.project.filter(id => open.includes(id)).sort());
    expect(expand('organization', f.org)).toEqual(shape.organization.filter(id => open.includes(id)).sort());
    // Another company's boards never appear unless the person can open them.
    expect(expand('organization', f.o2)).toEqual([f.rootB.id, f.teamB.id].filter(id => open.includes(id)).sort());
  }
  expect(phpAs(f.exec.id, 'echo json_encode(project_hierarchy_board_ids(current_user(), "organization", ' + f.o2 + '));')).toEqual([]);
  expect(phpAs(0, `echo json_encode(array_column(project_board_tree(${f.rootA.id}), 'id'));`).map(Number)).toEqual([f.rootA.id, f.teamA.id]);
  expect(phpAs(0, `echo json_encode([project_board_root_id(project_board_get(${f.teamA.id})), project_board_root_id(project_board_get(${f.rootA.id}))]);`)).toEqual([f.rootA.id, f.rootA.id]);
  expect(() => phpAs(f.exec.id, 'project_hierarchy_board_ids(current_user(), "bogus", 1);')).toThrow(/InvalidArgumentException/);
});
