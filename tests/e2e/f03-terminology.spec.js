// F03-T02: child projects read as Teams/Equipes; the staff set reads as Staff/Colaboradores.
const { test, expect } = require('@playwright/test');
const { fixture, boardUrl, actors, language, root, team } = require('./f03-fixtures');

let crew;
test.beforeEach(() => { crew = actors(); });
test.afterEach(async () => { await crew.dispose(); });
test.afterAll(() => require('./f03-fixtures').resetPilotData());

test('team and staff labels follow the user language', async () => {
  const f = fixture();
  const lead = f.user();
  const project = root(f, ' Root', f.org, { manager: [f.manager] });
  team(f, project, ' Squad', { manager: [lead] });
  const cases = [
    { lang: 'pt', teams: 'Equipes', create: 'Criar equipe', teamName: 'Nome da equipe', lead: 'Líder da equipe', staff: 'Colaboradores', staffTime: 'Tempo dos colaboradores' },
    { lang: 'en', teams: 'Teams', create: 'Create team', teamName: 'Team name', lead: 'Team lead', staff: 'Staff', staffTime: 'Staff time' },
  ];
  for (const c of cases) {
    const admin = f.user('admin');
    language([f.manager, admin], c.lang);
    const manager = await crew.as(f.manager);
    const board = await (await manager.r.get(boardUrl(project.id))).text();
    for (const text of [c.teams, c.create, c.teamName, c.lead]) expect(board).toContain(text);
    expect(board).not.toMatch(/Subproje|subprojet[oa]/); // the form keeps project_action=subproject
    const grid = await (await manager.r.get('/index.php?page=projects')).text();
    expect(grid).toContain(c.teams + ' (1)');
    const work = await (await (await crew.as(admin)).r.get('/index.php?page=work')).text();
    const staff = work.slice(work.indexOf('data-work-team-time'));
    expect(staff).toContain(c.staff);
    expect(staff).toContain(c.staffTime);
  }
  const czech = f.user('admin');
  language([czech], 'cs');
  const work = await (await (await crew.as(czech)).r.get('/index.php?page=work')).text();
  expect(work.slice(work.indexOf('data-work-team-time'))).toContain('Tým');
});
