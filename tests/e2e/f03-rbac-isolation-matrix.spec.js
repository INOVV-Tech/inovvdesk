// F03-T09: behavioral proof of plan §3.3 for two companies. Any cross-company visibility fails this spec.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, boardUrl, api, dbQuery, phpAs, actors, language, organization, agent, root, team, card, restrictedFront, internalTicket, ticketApi, status, scalar } = F;

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());
test.setTimeout(300_000);

const VIEW = ['R', 'T', 'S', 'cR', 'cT', 'cX', 'att', 'tR', 'tT'];
const WRITE = ['card', 'list', 'final', 'member', 'settings', 'edit'];
// Own-company expectations (§3.3). Everything of the other company is denied to every profile except admin.
const MATRIX = {
  contributor: { view: ['T', 'cT', 'cX', 'att', 'tT'], write: ['card', 'edit'] },
  teamManager: { view: ['T', 'cT', 'cX', 'att', 'tT'], write: WRITE },
  sibling: { view: ['S'], write: [] },
  rootManager: { view: ['R', 'T', 'S', 'cR', 'cT', 'att', 'tR', 'tT'], write: [] },
  executive: { view: ['R', 'T', 'S', 'cR', 'cT', 'att', 'tR', 'tT'], write: [] },
  grantWithoutMembership: { view: [], write: [] },
  companyAccess: { view: ['R', 'cR', 'tR'], write: [] },
  client: { view: [], write: [] },
  admin: { view: VIEW, write: WRITE },
};

async function company(f, admin, label) {
  const o = { org: organization(f.name + ' ' + label) };
  const a = (extra = {}, role = 'agent') => agent(f, [o.org], extra, role);
  o.people = { contributor: a(), teamManager: a(), sibling: a(), rootManager: a(), executive: a(), companyAccess: a({ can_view_all_company_projects: true }), client: a({}, 'user') };
  const p = o.people;
  o.R = root(f, ' ' + label + ' Root', o.org, { manager: [p.rootManager] });
  o.T = team(f, o.R, ' ' + label + ' Team', { manager: [p.teamManager], contributor: [p.contributor] });
  o.S = team(f, o.R, ' ' + label + ' Sibling', { contributor: [p.sibling] });
  o.front = restrictedFront(o.T, f.name + label + ' Restricted', [p.contributor]);
  o.cR = card(f, o.R, ' ' + label + ' root card');
  o.cT = card(f, o.T, ' ' + label + ' team card');
  o.cX = card(f, o.T, ' ' + label + ' restricted card', o.front);
  o.tR = internalTicket(f, o.R, o.cR);
  o.tT = internalTicket(f, o.T, o.cT);
  const upload = await (await admin.upload(o.cT, label + ' private bytes')).json();
  o.att = '/attachment.php?f=uploads/' + upload.file.filename;
  phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1"); echo json_encode(project_set_executive_access(${o.org}, ${p.executive.id}, true, $admin));`);
  language(Object.values(p));
  return o;
}

async function canView(s, o, key) {
  if (['R', 'T', 'S'].includes(key)) return (await status(s, boardUrl(o[key].id))) === 200;
  if (['cR', 'cT', 'cX'].includes(key)) return (await s.detail(o[key])).status() === 200;
  if (key === 'att') { const r = await s.r.get(o.att); return r.status() === 200 && (await r.text()).includes('private bytes'); }
  return (await status(s, '/index.php?page=ticket&id=' + o[key])) === 200;
}

async function canWrite(s, o, key) {
  const team = o.T.id;
  const codes = {
    card: async () => [(await s.form(team, 'card-scope', { card_id: String(o.cT), front_id: '0', delivery_id: '0' })).status(), 303],
    list: async () => [(await s.post('project-list-save', { id: o.T.open, name: 'Aberta' })).status(), 200],
    final: async () => [(await s.form(team, 'final-list', { final_list_id: String(o.T.done) })).status(), 303],
    member: async () => [(await s.form(team, 'role', { user_id: String(o.people.teamManager.id), role: 'manager' })).status(), 303],
    settings: async () => [(await s.form(team, 'settings', { objective: 'matrix' })).status(), 303],
    edit: async () => [(await ticketApi(s, 'quick-subject', { ticket_id: String(o.tT), title: scalar('SELECT title FROM tickets WHERE id=' + o.tT) })).status(), 200],
  };
  const [got, allowed] = await codes[key]();
  if (got !== allowed) expect([302, 401, 403, 404], key + ' denied with ' + got).toContain(got);
  return got === allowed;
}

function visibleBoardIds(html, json) {
  const ids = new Set([...html.matchAll(/data-project-board-id="(\d+)"/g)].map(m => Number(m[1])));
  for (const m of json.matchAll(/"type":"project","id":(\d+)/g)) ids.add(Number(m[1]));
  return ids;
}

test('RBAC and company isolation matrix (2 companies x 9 profiles)', async () => {
  const f = fixture();
  const admin = await crew.as();
  const one = await company(f, admin, 'One'), two = await company(f, admin, 'Two');
  // Grant row without membership: an agent of company Two with a raw grant for company One.
  const stray = agent(f, [two.org]);
  dbQuery(`INSERT INTO organization_executive_access (organization_id,user_id) VALUES (${one.org},${stray.id})`);
  language([stray]);
  const boards = [one.R, one.T, one.S, two.R, two.T, two.S].map(b => b.id);
  const failures = [];
  for (const [own, other] of [[one, two], [two, one]]) {
    const people = { ...own.people, grantWithoutMembership: own === one ? stray : null, admin: null };
    for (const [profile, person] of Object.entries(people)) {
      if (profile === 'grantWithoutMembership' && !person) continue;
      const s = person ? await crew.as(person) : admin;
      const expected = MATRIX[profile];
      for (const key of VIEW) {
        const got = await canView(s, own, key);
        if (got !== expected.view.includes(key)) failures.push(`${profile} view own ${key}: ${got}`);
        const foreign = await canView(s, other, key);
        if (foreign !== (profile === 'admin')) failures.push(`CROSS-ORG ${profile} view other ${key}: ${foreign}`);
      }
      for (const key of WRITE) {
        const got = await canWrite(s, own, key);
        if (got !== expected.write.includes(key)) failures.push(`${profile} write own ${key}: ${got}`);
        const foreign = await canWrite(s, other, key);
        if (foreign !== (profile === 'admin')) failures.push(`CROSS-ORG ${profile} write other ${key}: ${foreign}`);
      }
      // Search hits never cross companies; grid ∪ search board ids = boards answering 200.
      const json = await (await s.r.get(api('global-search') + '&limit=20&q=' + encodeURIComponent(f.name))).text();
      const cards = [...json.matchAll(/"type":"card","id":(\d+)/g)].map(m => Number(m[1]));
      for (const key of ['cR', 'cT', 'cX']) {
        if (cards.includes(other[key]) && profile !== 'admin') failures.push(`CROSS-ORG ${profile} search card ${key}`);
        if (cards.includes(own[key]) !== expected.view.includes(key)) failures.push(`${profile} search own card ${key}`);
      }
      if (profile !== 'client') {
        const listed = visibleBoardIds(await (await s.r.get('/index.php?page=projects')).text(), json);
        const open = [];
        for (const id of boards) if (await status(s, boardUrl(id)) === 200) open.push(id);
        const shown = boards.filter(id => listed.has(id));
        if (JSON.stringify(shown) !== JSON.stringify(open)) failures.push(`${profile} grid/search ${shown} != open ${open}`);
      }
      if (profile === 'admin') break;
    }
  }
  expect(failures).toEqual([]);
  // Denied writes changed nothing they should not: the restricted card stays restricted, no new teams or lists.
  for (const o of [one, two]) {
    expect(Number(scalar('SELECT front_id FROM project_cards WHERE id=' + o.cX))).toBe(o.front);
    expect(F.count('project_boards WHERE parent_board_id=' + o.R.id)).toBe(2);
    expect(F.count('project_lists WHERE board_id=' + o.T.id)).toBe(2);
  }
});
