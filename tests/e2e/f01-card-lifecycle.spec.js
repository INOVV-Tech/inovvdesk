// F01-T06: card time lifecycle (D01 with UC-1..UC-8): time before completion stays on the card, completion
// creates or reuses exactly one ticket and associates every card-only row in place, without widening visibility.
const { test, expect } = require('@playwright/test');
const { randomUUID } = require('crypto');
const { dbQuery, php } = require('./helpers');
const { fixture, session, enabled, access, associate, insert, scalar, count, sql } = require('./project-workspace-fixtures');
// Files run alphabetically on one shared install, and @pw001 (project-workspace-access) needs no pilot data before it.
test.afterAll(() => dbQuery(`UPDATE project_boards SET workspace_enabled=0; DELETE FROM project_blockers; DELETE FROM project_documents;
  UPDATE project_cards SET front_id=NULL, delivery_id=NULL; DELETE FROM project_deliveries; DELETE FROM project_fronts`));

const boot = "define('BASE_PATH','/var/www/html'); require BASE_PATH.'/config.php'; require BASE_PATH.'/includes/database.php'; require BASE_PATH.'/includes/functions.php'; require BASE_PATH.'/includes/auth.php';";
const sessions = [];
async function as(person) {
  const s = await session(person);
  sessions.push(s);
  return s;
}
test.afterEach(async () => { for (const s of sessions.splice(0)) await s.r.dispose(); });

// Card on restricted front A (agent has access); front B is restricted and only the board manager reads it.
async function pilot() {
  const f = fixture();
  f.admin = await as();
  await enabled(f, f.admin);
  f.id = f.card(f.name + 'Task', f.a, f.agent.id);
  f.frontA = insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES (" + f.a.id + ",'Back-end','restricted')");
  f.frontB = insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES (" + f.a.id + ",'Front-end','restricted')");
  await access(f.admin, f.a, f.frontA, f.agent, true);
  await place(f, f.frontA);
  f.writer = await as(f.agent);
  f.boss = await as(f.manager);
  return f;
}
async function place(f, front) {
  expect((await associate(f.admin, f.a, f.id, front)).status()).toBe(303);
}
async function ok(response) {
  response = await response;
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}
const work = (f, more = {}) => ({ card_id: f.id, worked_date: '2026-11-24', minutes: 25, operation_id: randomUUID(), ...more });
const log = (f, actor = f.writer, more = {}) => ok(actor.post('project-card-time', work(f, more)));
const move = (f, to, extra = {}, actor = f.writer) => actor.post('project-card-move', { card_id: f.id, to_list_id: to, order: [f.id], ...extra });
const complete = (f, extra, actor) => move(f, f.a.done, extra, actor);
const reopen = f => ok(move(f, f.a.open));
const tickets = f => count('tickets WHERE project_card_id=' + f.id);
const linked = f => Number(scalar('SELECT ticket_id FROM project_card_ticket_links WHERE ended_at IS NULL AND card_id=' + f.id) || 0);
const column = f => Number(scalar('SELECT list_id FROM project_cards WHERE id=' + f.id));
// Every column except ticket_id: association must leave id, front, minutes, rates, user and dates unchanged.
const rows = f => dbQuery("SELECT id,user_id,started_at,ended_at,duration_minutes,billable_rate,cost_rate,is_billable,audience,project_card_id,project_id,IFNULL(front_id_at_entry,'-') FROM ticket_time_entries WHERE project_card_id=" + f.id + ' ORDER BY id');
const ticketOf = f => dbQuery('SELECT DISTINCT IFNULL(ticket_id,0) FROM ticket_time_entries WHERE project_card_id=' + f.id).trim().split('\n').slice(1).map(Number);
const history = (f, kind = 'completed') => dbQuery("SELECT IFNULL(ticket_id,0) FROM project_card_history WHERE kind='" + kind + "' AND card_id=" + f.id + ' ORDER BY id').trim().split('\n').slice(1).map(Number);
const support = (f, org = f.org) => insert("INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id) VALUES (LEFT(REPLACE(UUID(),'-',''),16),'Suporte externo'," + f.client.id + ',' + f.agent.id + ',' + org + ',(SELECT MAX(id) FROM statuses))');
const b64 = value => "json_decode(base64_decode('" + Buffer.from(JSON.stringify(value)).toString('base64') + "'),true)";
function run(reader, expr) {
  const who = reader === null ? '$reader=null;' : '$_SESSION["user_id"]=' + reader + '; $reader=current_user();';
  const out = php(boot + who + ' try { echo json_encode(["ok"=>' + expr + ']); } catch (Throwable $e) { echo json_encode(["error"=>$e->getMessage(),"code"=>$e->getCode()]); }');
  return JSON.parse(out.trim().split('\n').pop());
}

test('@f01-lc-time-no-ticket time before completion stays on the card and creates no ticket (UC-1, A1)', async () => {
  const f = await pilot();
  const result = await log(f);
  expect(result.ticket_id).toBeNull();
  expect(ticketOf(f)).toEqual([0]);
  expect(tickets(f)).toBe(0);
  expect(linked(f)).toBe(0);
  // A1: the card actions no longer create internal tickets.
  for (const [action, payload] of [['project-card-time', work(f, { ticket_mode: 'create' })], ['project-card-time', work(f, { ticket_mode: 'existing', ticket_id: 1 })],
    ['project-card-ticket', { card_id: f.id, operation_id: randomUUID(), ticket_mode: 'create' }]]) {
    const r = await f.writer.post(action, payload);
    expect(r.status(), action).toBe(400);
    expect((await r.json()).error).toBeTruthy(); // Text is translated by F03 (REQ-1).
  }
  expect(tickets(f)).toBe(0);
  expect(count('ticket_time_entries WHERE project_card_id=' + f.id)).toBe(1);
});

test('@f01-lc-complete-all-fronts completion creates one ticket and associates every card-only row in place (UC-2, UC-4)', async () => {
  const f = await pilot();
  await log(f); await log(f, f.writer, { minutes: 10 });
  await place(f, f.frontB);
  await log(f, f.boss, { minutes: 40 });
  const before = rows(f);
  expect(before.trim().split('\n')).toHaveLength(4);
  // The card is now on front B, which only the manager reads; the agent cannot complete it (404).
  expect((await complete(f, { justification: '' })).status()).toBe(404);
  const result = await ok(complete(f, { justification: '' }, f.boss));
  const t = linked(f);
  expect(t).toBeGreaterThan(0);
  expect(result.ticket_id).toBe(t);
  expect(tickets(f)).toBe(1);
  expect(scalar('SELECT CONCAT_WS("|",audience,project_card_id,project_id,front_id_at_entry,assignee_id) FROM tickets WHERE id=' + t))
    .toBe(['project_internal', f.id, f.a.id, f.frontB, f.manager.id].join('|'));
  expect(ticketOf(f)).toEqual([t]);
  expect(rows(f)).toBe(before);
  expect(history(f)).toEqual([t]);
  expect(column(f)).toBe(f.a.done);
  expect(run(f.adminId, 'delete_ticket(' + t + ')').ok).toBe(false);
  expect(count('tickets WHERE id=' + t)).toBe(1);
});

test('@f01-lc-zero-hours justification-only completion creates exactly one ticket and no time rows (UC-2, UC-3)', async () => {
  const f = await pilot();
  const entries = count('ticket_time_entries');
  const result = await ok(complete(f, { justification: 'Resolvido sem horas' }));
  const t = linked(f);
  expect(t).toBeGreaterThan(0);
  expect(result.ticket_id).toBe(t);
  expect(tickets(f)).toBe(1);
  expect(count('ticket_time_entries')).toBe(entries);
  expect(count('ticket_time_entries WHERE ticket_id=' + t)).toBe(0);
  expect(history(f)).toEqual([t]);
  // Without hours or reason the gate still refuses, and nothing is written.
  const g = await pilot();
  const refused = await complete(g, { justification: '' });
  expect(refused.status()).toBe(409);
  expect([tickets(g), linked(g), history(g).length, column(g)]).toEqual([0, 0, 0, g.a.open]);
});

test('@f01-lc-reopen-reuse reopen and recomplete reuse the ticket, also after a front change (UC-5)', async () => {
  const f = await pilot();
  await log(f);
  await ok(complete(f, { justification: '' }));
  const t = linked(f);
  await reopen(f);
  expect(history(f, 'reopened')).toEqual([0]);
  expect(linked(f)).toBe(t);
  // Front change while reopened: the new card-only rows join the same ticket at recompletion.
  await place(f, f.frontB);
  const later = await log(f, f.boss, { minutes: 15 });
  expect(later.ticket_id).toBeNull();
  await ok(complete(f, { justification: '' }, f.boss));
  expect(linked(f)).toBe(t);
  expect(tickets(f)).toBe(1);
  expect(ticketOf(f)).toEqual([t]);
  expect(history(f)).toEqual([t, t]);
  // While the link is usable (same front), new time attaches to it directly.
  await place(f, f.frontA);
  await reopen(f);
  expect((await log(f)).ticket_id).toBe(t);
});

test('@f01-lc-complete-with-time completion with new hours and its replay return the same ticket (L4, L11)', async () => {
  const f = await pilot();
  await log(f);
  const payload = { card_id: f.id, to_list_id: f.a.done, order: [f.id], time: work(f, { minutes: 5 }) };
  const first = await ok(f.writer.post('project-card-move', payload));
  const t = linked(f);
  expect(first.ticket_id).toBe(t);
  expect(ticketOf(f)).toEqual([t]);
  expect(count('ticket_time_entries WHERE project_card_id=' + f.id)).toBe(2);
  expect(await ok(f.writer.post('project-card-move', payload))).toEqual(first);
  expect([tickets(f), history(f).length, count('ticket_time_entries WHERE project_card_id=' + f.id)]).toEqual([1, 1, 2]);
});

test('@f01-lc-support-reuse an external support ticket is reused with its status unchanged (UC-6)', async () => {
  const f = await pilot();
  await log(f);
  const s = support(f);
  const status = scalar('SELECT status_id FROM tickets WHERE id=' + s);
  expect((await ok(f.writer.post('project-card-ticket', { card_id: f.id, operation_id: randomUUID(), ticket_mode: 'existing', ticket_id: s }))).ticket_id).toBe(s);
  expect((await log(f, f.writer, { minutes: 7 })).ticket_id).toBe(s);
  await ok(complete(f, { justification: '' }));
  expect(tickets(f)).toBe(0);
  expect(linked(f)).toBe(s);
  expect(ticketOf(f)).toEqual([s]);
  expect(scalar('SELECT status_id FROM tickets WHERE id=' + s)).toBe(status);
  expect(history(f)).toEqual([s]);
  // A6/REQ-3: a ticket rate sync keeps card-origin rows at their write-time rate; support rows still sync.
  await ok(f.writer.post('app-log-time', { ticket_id: s, duration_minutes: 5 }));
  const cardRates = () => dbQuery('SELECT id,billable_rate FROM ticket_time_entries WHERE project_card_id=' + f.id + ' ORDER BY id');
  const before = cardRates();
  expect(run(f.adminId, 'ensure_ticket_custom_billable_rate_column()').ok).toBe(true);
  dbQuery('UPDATE tickets SET custom_billable_rate=432.10 WHERE id=' + s);
  expect(run(f.adminId, 'sync_ticket_time_entry_billable_rates(' + s + ')').ok).toBe(true);
  expect(cardRates()).toBe(before);
  expect(scalar('SELECT billable_rate FROM ticket_time_entries WHERE project_card_id IS NULL AND ticket_id=' + s)).toBe('432.10');
});

test('@f01-lc-support-refused an unusable support link refuses the completion and writes nothing (UC-6)', async () => {
  const f = await pilot();
  await log(f);
  const other = insert('INSERT INTO organizations (name) VALUES (' + sql(f.name + 'Outra') + ')');
  const s = support(f, other);
  dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + f.id + ',' + s + ')');
  const before = rows(f);
  const r = await complete(f, { justification: '' });
  expect(r.status(), await r.text()).toBe(409);
  expect([tickets(f), linked(f), history(f).length, column(f)]).toEqual([0, s, 0, f.a.open]);
  expect(ticketOf(f)).toEqual([0]);
  expect(rows(f)).toBe(before);
});

test('@f01-lc-parallel two parallel completions give one ticket and one history row (UC-7)', async () => {
  const f = await pilot();
  await log(f);
  const results = await Promise.all([complete(f, { justification: 'A' }), complete(f, { justification: 'B' }, f.boss)]);
  for (const r of results) expect(r.status(), await r.text()).toBe(200);
  expect([tickets(f), history(f).length, count('project_card_ticket_links WHERE card_id=' + f.id)]).toEqual([1, 1, 1]);
  expect(ticketOf(f)).toEqual([linked(f)]);
});

test('@f01-lc-rollback a forced failure after the ticket insert rolls everything back (L12)', async () => {
  const f = await pilot();
  await log(f);
  const before = [count('tickets'), count('project_card_ticket_links'), rows(f)];
  dbQuery("CREATE TRIGGER f01_force_fail BEFORE INSERT ON project_card_history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='f01 forced failure'");
  try {
    const r = await complete(f, { justification: '' });
    expect(r.status()).toBe(500);
  } finally {
    dbQuery('DROP TRIGGER IF EXISTS f01_force_fail');
  }
  expect([count('tickets'), count('project_card_ticket_links'), rows(f)]).toEqual(before);
  expect([tickets(f), linked(f), history(f).length, column(f)]).toEqual([0, 0, 0, f.a.open]);
  expect(ticketOf(f)).toEqual([0]);
});

test('@f01-lc-visibility association never widens visibility in ledger and ticket-centric readers (UC-8, L18)', async () => {
  const f = await pilot();
  const own = (await log(f)).entry_id;
  await place(f, f.frontB);
  const hidden = (await log(f, f.boss, { minutes: 40 })).entry_id;
  const seen = reader => (run(reader, 'time_ledger_query($reader,' + b64({ card_ids: [f.id] }) + ')').ok || []).map(r => r.id).sort((a, b) => a - b);
  const view = () => [seen(f.agent.id), seen(f.viewer.id), seen(f.manager.id).length,
    run(f.client.id, 'time_ledger_query($reader,' + b64({ organization_ids: [f.org], card_ids: [f.id] }) + ')').ok];
  const before = view();
  expect(before).toEqual([[own], [], 2, []]);
  await ok(complete(f, { justification: '' }, f.boss));
  const t = linked(f);
  expect(view()).toEqual(before);
  // Ticket-centric readers: a reader who sees T but not front B never sees the front-B row.
  const ticketView = reader => {
    const v = run(reader, '[array_column(get_ticket_time_entries(' + t + '),"id"), get_ticket_time_total(' + t + '), get_ticket_time_breakdown(' + t + ')["total"], get_ticket_participant_time_minutes(' + t + ',[' + f.agent.id + ',' + f.manager.id + '])]').ok;
    v[0].sort((a, b) => a - b);
    return v;
  };
  const split = (a, m) => ({ [f.agent.id]: a, [f.manager.id]: m });
  expect(ticketView(f.agent.id)).toEqual([[own], 25, 25, split(25, 0)]);
  expect(ticketView(f.manager.id)).toEqual([[own, hidden].sort((a, b) => a - b), 65, 65, split(25, 40)]);
  expect(ticketView(f.viewer.id)).toEqual([[], 0, 0, split(0, 0)]);
  expect(ticketView(f.client.id)).toEqual([[], 0, 0, split(0, 0)]);
});
