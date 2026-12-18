// R02 (task B): start / pause / resume / stop timer workflows on support and project_internal tickets, across the
// ticket API, the ticket form and the app API; read-only profiles can never create timer time.
// The agent API has no timer actions (agent-log-time is the only agent time writer and is covered by int-wave01).
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, dbQuery, phpAs, agent, root, team, card, restrictedFront, internalTicket, supportTicket, language, count, scalar, sql } = F;

const tracked = [];
const track = f => { tracked.push(f); return f; };
const ids = query => F.lines(dbQuery(query)).filter(Boolean).map(Number);

test.afterAll(() => {
  if (!tracked.length) return;
  const names = tracked.map(f => f.name), list = a => a.length ? a.join(',') : '0';
  const like = column => names.map(n => `${column} LIKE ${sql(n + '%')}`).join(' OR ');
  const boards = ids(`SELECT id FROM project_boards WHERE ${like('name')}`);
  const users = ids(`SELECT id FROM users WHERE first_name IN (${names.map(sql).join(',')})`);
  const orgs = ids(`SELECT id FROM organizations WHERE ${like('name')}`);
  const tickets = ids(`SELECT id FROM tickets WHERE project_id IN (${list(boards)}) OR ${like('title')}`);
  dbQuery(`DELETE FROM ticket_time_entries WHERE project_id IN (${list(boards)}) OR ticket_id IN (${list(tickets)}) OR user_id IN (${list(users)});
    DELETE FROM tickets WHERE id IN (${list(tickets)});
    DELETE FROM project_boards WHERE id IN (${list(boards)}) AND parent_board_id IS NOT NULL;
    DELETE FROM project_boards WHERE id IN (${list(boards)});
    DELETE FROM users WHERE id IN (${list(users)});
    DELETE FROM organizations WHERE id IN (${list(orgs)})`);
  F.resetPilotData();
  expect(ids(`SELECT id FROM project_boards WHERE ${like('name')} UNION SELECT id FROM tickets WHERE ${like('title')}`)).toEqual([]);
});

// Open or closed timer row state for (ticket, user): "open|paused|duration|audience|card|project|front|source".
const state = (ticket, user) => scalar(`SELECT IFNULL((SELECT CONCAT_WS('|', ended_at IS NULL, paused_at IS NOT NULL, duration_minutes, audience, IFNULL(project_card_id,''), IFNULL(project_id,''), IFNULL(front_id_at_entry,''), is_manual) FROM ticket_time_entries WHERE ticket_id=${ticket} AND user_id=${user.id} ORDER BY id DESC LIMIT 1),'none')`);
const rows = (ticket, user) => count(`ticket_time_entries WHERE ticket_id=${ticket} AND user_id=${user.id}`);
const clear = ticket => dbQuery('DELETE FROM ticket_time_entries WHERE ticket_id=' + ticket);

const ticketApi = (s, action, t) => F.ticketApi(s, action, { ticket_id: String(t) });
const appApi = (s, action, t) => s.post('app-ticket-timer-action', { ticket_id: t, action });
const form = (s, t, field) => s.r.post('/index.php?page=ticket&id=' + t, { maxRedirects: 0, form: { csrf_token: s.csrf, [field]: '1' } });

// Sequence start -> pause -> resume -> stop through one driver; each step returns the response status and the row state.
async function lifecycle(driver, t, user, expectation) {
  const out = [];
  for (const step of ['start', 'pause', 'resume', 'stop']) {
    const response = await driver(step, t);
    expect(response.status(), `${step}: ${await response.text()}`).toBeLessThan(400);
    out.push(state(t, user));
  }
  const [started, paused, resumed, stopped] = out.map(s => s.split('|'));
  expect([started[0], started[1]]).toEqual(['1', '0']);   // open, not paused
  expect([paused[0], paused[1]]).toEqual(['1', '1']);     // open, paused
  expect([resumed[0], resumed[1]]).toEqual(['1', '0']);   // open, running again
  expect([stopped[0], stopped[1]]).toEqual(['0', '0']);   // closed
  expect(Number(stopped[2])).toBeGreaterThanOrEqual(1);   // stop writes the elapsed minutes (minimum 1)
  expect(rows(t, user)).toBe(1);                           // pause/resume/stop never add rows
  expect(stopped.slice(3)).toEqual(expectation);
}

test('@r02-t1 support ticket: ticket API and ticket form timers (start, pause, resume, stop)', async () => {
  const f = track(fixture()), crew = F.actors();
  const a = agent(f, [f.org], { ticket_scope: 'all' });
  const t = supportTicket(f, f.org, ' Support timers');
  language([a]);
  const s = await crew.as(a);
  try {
    await lifecycle(async (step, id) => ticketApi(s, step + '-timer', id), t, a, ['support', '', '', '', '0']);
    // A closed timer cannot be paused, resumed or stopped again.
    for (const step of ['pause', 'resume', 'stop']) expect((await ticketApi(s, step + '-timer', t)).status()).toBe(400);
    expect(rows(t, a)).toBe(1);
    clear(t);
    // Ticket form: start_timer then stop_timer_now (the form redirects).
    expect((await form(s, t, 'start_timer')).status()).toBe(302);
    expect(state(t, a).split('|').slice(0, 2)).toEqual(['1', '0']);
    expect((await form(s, t, 'stop_timer_now')).status()).toBe(302);
    const closed = state(t, a).split('|');
    expect([closed[0], closed[1], closed[3]]).toEqual(['0', '0', 'support']);
    expect(Number(closed[2])).toBeGreaterThanOrEqual(0); // the form stop does not round up to one minute
    expect(rows(t, a)).toBe(1);
  } finally { await crew.dispose(); }
});

test('@r02-t2 support ticket: app API timer actions (start, pause, resume, stop)', async () => {
  const f = track(fixture()), crew = F.actors();
  const a = agent(f, [f.org], { ticket_scope: 'all' });
  const t = supportTicket(f, f.org, ' App timers');
  language([a]);
  const s = await crew.as(a);
  try {
    await lifecycle((step, id) => appApi(s, step, id), t, a, ['support', '', '', '', '0']);
    for (const step of ['pause', 'resume', 'stop']) expect((await appApi(s, step, t)).status()).toBe(400);
    expect((await appApi(s, 'bogus', t)).status()).toBe(422);
    expect(rows(t, a)).toBe(1);
  } finally { await crew.dispose(); }
});

test('@r02-t3 project_internal ticket: contributor runs full timer lifecycle with project origin; read-only profiles cannot start one', async () => {
  const f = track(fixture()), crew = F.actors();
  const mk = () => agent(f, [f.org], { ticket_scope: 'all' });
  const P = { contributor: mk(), viewer: mk(), rootManager: mk(), executive: mk() };
  const rootBoard = root(f, ' Root', f.org, { manager: [P.rootManager] });
  const teamBoard = team(f, rootBoard, ' Team', { contributor: [P.contributor], viewer: [P.viewer] });
  const front = restrictedFront(teamBoard, f.name + ' Front', [P.contributor]);
  const c = card(f, teamBoard, ' Card', front);
  const t = internalTicket(f, teamBoard, c, front, ' Internal timers');
  phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1");
    echo json_encode(project_set_executive_access(${f.org}, ${P.executive.id}, true, $admin));`);
  language(Object.values(P));
  const s = {};
  for (const [k, p] of Object.entries(P)) s[k] = await crew.as(p);
  try {
    const origin = ['project_internal', String(c), String(teamBoard.id), String(front), '0'];
    await lifecycle((step, id) => ticketApi(s.contributor, step + '-timer', id), t, P.contributor, origin);
    clear(t);
    await lifecycle((step, id) => appApi(s.contributor, step, id), t, P.contributor, origin);
    clear(t);

    for (const k of ['viewer', 'rootManager', 'executive']) {
      for (const [label, call] of [['ticket API', () => ticketApi(s[k], 'start-timer', t)], ['app API', () => appApi(s[k], 'start', t)],
        ['ticket form', () => form(s[k], t, 'start_timer')]]) {
        const response = await call();
        if (label !== 'ticket form') expect([401, 403, 404, 409], `${k} ${label}`).toContain(response.status());
        expect(rows(t, P[k]), `${k} ${label} created a row`).toBe(0);
        expect(count('ticket_time_entries WHERE ticket_id=' + t), `${k} ${label} wrote time`).toBe(0);
      }
      // Pause, resume and stop without a timer change nothing and add nothing.
      for (const step of ['pause', 'resume', 'stop']) {
        expect((await ticketApi(s[k], step + '-timer', t)).status(), `${k} ${step}`).toBeGreaterThanOrEqual(400);
        expect((await appApi(s[k], step, t)).status(), `${k} app ${step}`).toBeGreaterThanOrEqual(400);
      }
      expect(rows(t, P[k])).toBe(0);
    }
  } finally { await crew.dispose(); }
});

test('@r02-t4 read-only profile with a timer row left from an earlier role: it can only close its own row, never extend or create time', async () => {
  const f = track(fixture()), crew = F.actors();
  const viewer = agent(f, [f.org], { ticket_scope: 'all' });
  const other = agent(f, [f.org], { ticket_scope: 'all' });
  const rootBoard = root(f, ' Root', f.org, {});
  const teamBoard = team(f, rootBoard, ' Team', { viewer: [viewer], contributor: [other] });
  const c = card(f, teamBoard, ' Card');
  const t = internalTicket(f, teamBoard, c, null, ' Legacy timer');
  language([viewer, other]);
  const s = await crew.as(viewer);
  // Started 5 minutes ago in the application's clock (the database clock may use another timezone).
  const seed = user => phpAs(0, `$at = date('Y-m-d H:i:s', time() - 300); db_insert('ticket_time_entries', ['ticket_id'=>${t},'user_id'=>${user.id},
    'started_at'=>$at,'duration_minutes'=>0,'is_billable'=>1,'is_manual'=>0,'created_at'=>$at,'audience'=>'project_internal',
    'project_card_id'=>${c},'project_id'=>${teamBoard.id}]); echo json_encode(true);`);
  try {
    seed(viewer); seed(other);
    const before = state(t, other);
    // Timer actions are scoped to the caller's own row: they cannot touch another user's running timer.
    for (const step of ['pause', 'resume', 'stop']) {
      await ticketApi(s, step + '-timer', t); await appApi(s, step, t);
    }
    expect(state(t, other)).toBe(before);
    expect(rows(t, viewer)).toBe(1);
    expect(count('ticket_time_entries WHERE ticket_id=' + t)).toBe(2);
    // The viewer's own row ended (closing a stranded timer) with at most the elapsed time and no new row.
    const mine = state(t, viewer).split('|');
    expect(mine[0]).toBe('0');
    expect(Number(mine[2])).toBeLessThanOrEqual(6);
  } finally { await crew.dispose(); }
});
