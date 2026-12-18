// F03-T07/T08: team list and company overview without hours; counts follow the reader's scope.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, boardUrl, scalar, dbQuery, phpAs, actors, language, organization, agent, root, team, card, restrictedFront, status } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

const attr = (html, id, name) => {
  const m = html.match(new RegExp('data-team-id="' + id + '"[^>]*' + name + '="(\\d+)"')) || html.match(new RegExp(name + '="(\\d+)"[^>]*data-team-id="' + id + '"'));
  return m ? Number(m[1]) : null;
};

function world() {
  const f = fixture();
  f.lead = agent(f, [f.org]); f.member = agent(f, [f.org]); f.rootManager = agent(f, [f.org]);
  f.project = root(f, ' Root', f.org, { manager: [f.rootManager] });
  f.team = team(f, f.project, ' Squad', { manager: [f.lead], contributor: [f.member] });
  f.secret = restrictedFront(f.team, f.name + ' Secret', [f.member]);
  card(f, f.team, ' Open 1'); card(f, f.team, ' Open 2'); card(f, f.team, ' Secret open', f.secret);
  const done = card(f, f.team, ' Done 1');
  dbQuery('UPDATE project_cards SET list_id=' + f.team.done + ' WHERE id=' + done);
  dbQuery(`INSERT INTO project_deliveries (board_id,name,due_date,owner_id) VALUES (${f.team.id},'Late',DATE_SUB(CURDATE(),INTERVAL 3 DAY),${f.lead.id}),
    (${f.team.id},'Later',DATE_ADD(CURDATE(),INTERVAL 9 DAY),${f.lead.id})`);
  language([f.lead, f.member, f.rootManager]);
  return f;
}

test('team list counts equal the cards each reader sees on the team board', async () => {
  const f = world();
  for (const [person, open] of [[f.rootManager, 2], [{ id: f.adminId }, 3]]) {
    const s = await crew.as(person.email ? person : undefined);
    const html = await (await s.r.get(boardUrl(f.project.id))).text();
    expect(html).toContain('data-project-children');
    expect(attr(html, f.team.id, 'data-open-cards')).toBe(open);
    expect(attr(html, f.team.id, 'data-done-cards')).toBe(1);
    expect(attr(html, f.team.id, 'data-members')).toBe(2);
    expect(attr(html, f.team.id, 'data-overdue')).toBe(1);
    if (person.email) expect(html).toContain('Líder da equipe'); // pt reader
    // Same reader on the team board: active cards rendered = open + done.
    const board = await (await s.r.get(boardUrl(f.team.id, 'board'))).text();
    expect((board.match(/data-project-card-json=/g) || []).length).toBe(open + 1);
  }
  // A team-only member opens the team without seeing the root name; only the root manager creates teams.
  const member = await crew.as(f.member);
  const page = await (await member.r.get(boardUrl(f.team.id))).text();
  expect(page).not.toContain(f.name + ' Root');
  expect(await status(member, boardUrl(f.project.id))).toBe(302);
  expect((await member.form(f.project.id, 'subproject', { name: 'X', manager_id: String(f.lead.id) })).status()).toBe(302); // root not visible
  expect(F.count('project_boards WHERE parent_board_id=' + f.project.id)).toBe(1);
  const lead = await crew.as(f.lead);
  expect((await lead.form(f.team.id, 'subproject', { name: 'X', manager_id: String(f.lead.id) })).status()).toBe(409);
});

test('final column of a pilot board offers no add-card action', async () => {
  const f = world();
  const s = await crew.as(f.lead);
  const html = await (await s.r.get(boardUrl(f.team.id, 'board'))).text();
  const column = id => html.slice(html.indexOf('data-project-list-id="' + id + '"'), html.indexOf('data-project-list="' + id + '"') + 4000);
  expect(column(f.team.open)).toContain('data-project-action="card-open-create" data-project-list-id="' + f.team.open + '"');
  expect(html).not.toContain('data-project-action="card-open-create" data-project-list-id="' + f.team.done + '"');
});

test('company overview shows per-scope content; management counters only for admin or the executive', async () => {
  const f = world();
  const o2 = organization(f.name + ' O2');
  const empty = organization(f.name + ' Empty');
  root(f, ' OtherRoot', o2, { manager: [agent(f, [o2])] });
  const exec = agent(f, [f.org]);
  language([exec]);
  phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1"); echo json_encode(project_set_executive_access(${f.org}, ${exec.id}, true, $admin));`);
  const url = id => '/index.php?page=projects&organization_id=' + id;
  const surface = html => html.slice(html.indexOf('data-projects-surface'), html.indexOf('</section>', html.indexOf('data-projects-surface')));
  const get = async (s, id) => (await (await s.r.get(url(id))).text());

  const executive = await crew.as(exec);
  const mine = await get(executive, f.org);
  expect(mine).toContain('data-company-overview');
  expect(mine).toMatch(new RegExp('data-overview-management[^>]*data-overview-projects="2"[^>]*data-overview-teams="1"[^>]*data-overview-open-cards="2"[^>]*data-overview-done-cards="1"[^>]*data-overview-overdue="1"'));
  expect(mine).toContain('Visão da empresa');
  for (const name of [' Root', ' Squad']) expect(mine).toContain(f.name + name);
  expect(mine).not.toContain(f.name + ' Secret open');
  // Another company renders exactly like an empty one: nothing of it, no header.
  const foreign = surface(await get(executive, o2)), blank = surface(await get(executive, empty));
  expect(foreign).toBe(blank);
  for (const leak of ['OtherRoot', f.name + ' O2', 'data-overview-management']) expect(foreign).not.toContain(leak);
  // Invalid ids keep the default grid.
  for (const id of ['2147483646', 'abc', '-1']) {
    const html = await get(executive, id);
    expect(html).toContain('data-project-grid');
    expect(html).not.toContain('data-company-overview');
  }

  // A root manager sees the boards of the company without management counters.
  const manager = await crew.as(f.rootManager);
  const scoped = await get(manager, f.org);
  expect(scoped).toContain(f.name + ' Squad');
  expect(scoped).not.toContain('data-overview-management');
  // Admin gets the counters for any company; links come from the grid and the organizations page.
  const admin = await crew.as();
  expect(await get(admin, o2)).toContain('data-overview-management');
  expect(await (await admin.r.get('/index.php?page=projects')).text()).toContain('page=projects&amp;organization_id=' + f.org);
  expect(await (await admin.r.get('/index.php?page=admin&section=organizations')).text()).toContain('page=projects&amp;organization_id=' + f.org);
});
