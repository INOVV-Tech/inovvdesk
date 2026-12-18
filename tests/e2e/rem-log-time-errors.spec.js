// R01/B: app-log-time and agent-log-time answer the writer's 403/409 (never 500) and write nothing.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, dbQuery, phpAs, agent, root, team, card, internalTicket, supportTicket, language, count, sql } = F;

let f;
test.afterAll(() => {
  if (!f) return;
  const t = F.lines(dbQuery(`SELECT id FROM tickets WHERE title LIKE ${sql(f.name + '%')}`)).filter(Boolean).join(',') || '0';
  dbQuery(`DELETE FROM ticket_time_entries WHERE ticket_id IN (${t})`);
  F.resetPilotData();
});

const calls = {
  'app-log-time': (a, t) => a.post('app-log-time', { ticket_id: t, duration_minutes: 6 }),
  'agent-log-time': (a, t) => a.post('agent-log-time', { ticket_id: t, duration_minutes: 4 })
};
const rows = t => count('ticket_time_entries WHERE ticket_id=' + t);

test('rejected log-time answers 403/409 with the JSON error shape and writes nothing', async () => {
  f = fixture();
  const crew = F.actors();
  const mk = () => agent(f, [f.org], { ticket_scope: 'all' });
  const P = { viewer: mk(), contributor: mk(), rootManager: mk(), executive: mk() };
  const rootBoard = root(f, ' Root', f.org, { manager: [P.rootManager] });
  const teamBoard = team(f, rootBoard, ' Team', { contributor: [P.contributor], viewer: [P.viewer] });
  F.phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1");
    echo json_encode(project_set_executive_access(${f.org}, ${P.executive.id}, true, $admin));`);
  language(Object.values(P));
  const internal = internalTicket(f, teamBoard, card(f, teamBoard, ' C'), null, ' Internal');
  const support = supportTicket(f, f.org);
  try {
    for (const [name, call] of Object.entries(calls)) {
      for (const who of ['viewer', 'rootManager', 'executive']) {
        const response = await call(await crew.as(P[who]), internal);
        expect([403, 409], `${name}/${who}`).toContain(response.status());
        expect(await response.json(), `${name}/${who}`).toMatchObject({ success: false });
        expect(rows(internal), `${name}/${who}`).toBe(0);
      }
      const ok = await call(await crew.as(P.contributor), internal);
      expect(ok.status(), `${name}/contributor`).toBe(200);
      expect(rows(internal)).toBe(1);
      dbQuery('DELETE FROM ticket_time_entries WHERE ticket_id=' + internal);
      // Support ticket path is unchanged.
      expect((await call(await crew.as(P.viewer), support)).status(), `${name}/support`).toBe(200);
      expect(rows(support)).toBe(1);
      dbQuery('DELETE FROM ticket_time_entries WHERE ticket_id=' + support);
    }
  } finally { await crew.dispose(); }
});
