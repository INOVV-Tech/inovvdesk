// F01-T04: the canonical writer time_entry_write (contract section 5) and origin-safe corrections.
const { test, expect } = require('@playwright/test');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { dbContainer, webContainer } = require('./env');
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

async function pilot() {
  const f = fixture();
  f.admin = await as();
  await enabled(f, f.admin);
  f.cardId = f.card(f.name + 'Task', f.a, f.agent.id);
  f.front = insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES (" + f.a.id + ",'Back-end','restricted')");
  await access(f.admin, f.a, f.front, f.agent, true);
  expect((await associate(f.admin, f.a, f.cardId, f.front)).status()).toBe(303);
  return f;
}
function ticket(f, audience, card = null) {
  const origin = audience === 'project_internal' ? [card, f.a.id, f.front] : ['NULL', 'NULL', 'NULL'];
  return insert('INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id,audience,project_card_id,project_id,front_id_at_entry) VALUES ('
    + ["LEFT(REPLACE(UUID(),'-',''),16)", sql(f.name + audience), f.agent.id, f.agent.id, f.org, '(SELECT MIN(id) FROM statuses)', sql(audience), ...origin].join(',') + ')');
}
const link = (card, id) => dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + card + ',' + id + ')');
const code = (actor, expr) => boot + '$_SESSION["user_id"]=' + actor + '; try { $r = ' + expr
  + '; echo json_encode(["ok"=>$r]); } catch (Throwable $e) { echo json_encode(["error"=>get_class($e),"code"=>$e->getCode()]); }';
const parse = out => JSON.parse(out.trim().split('\n').pop());
const call = (actor, expr) => parse(php(code(actor, expr)));
const span = "['started_at'=>'2026-11-24 09:00:00','ended_at'=>'2026-11-24 09:30:00','duration_minutes'=>30]";
const card = id => "['audience'=>'project_internal','project_card_id'=>" + id + ']';
const supportOrigin = "['audience'=>'support']";
const write = (actor, ticketId, origin, data = span) =>
  call(actor, 'time_entry_write(current_user(),' + (ticketId ?? 'null') + ',' + actor + ',' + data + ',' + (origin ?? 'null') + ')');
const row = id => scalar("SELECT CONCAT_WS('|',IFNULL(ticket_id,'-'),audience,IFNULL(project_card_id,'-'),IFNULL(project_id,'-'),IFNULL(front_id_at_entry,'-')) FROM ticket_time_entries WHERE id=" + id);
const project = (f, ticketId, cardId = f.cardId) => [ticketId ?? '-', 'project_internal', cardId, f.a.id, f.front].join('|');
const refused = (result, error, status) => {
  expect(result.error, JSON.stringify(result)).toBe(error);
  if (status) expect(result.code).toBe(status);
};

test('@f01-writer-matrix origin derivation and rejection across ticket kinds', async () => {
  const f = await pilot(), a = f.agent.id;
  const support = ticket(f, 'support'), linked = ticket(f, 'support'), internal = ticket(f, 'project_internal', f.cardId);
  const other = f.card('Outro'), foreign = ticket(f, 'project_internal', other);
  link(f.cardId, linked);
  const before = count('ticket_time_entries');
  // origin null: derived from the ticket
  expect(row(write(a, support, null).ok)).toBe([support, 'support', '-', '-', '-'].join('|'));
  expect(row(write(a, internal, null).ok)).toBe(project(f, internal));
  refused(write(a, null, null), 'InvalidArgumentException');
  // explicit support origin: the ticket must be support
  expect(row(write(a, support, supportOrigin).ok)).toBe([support, 'support', '-', '-', '-'].join('|'));
  refused(write(a, internal, supportOrigin), 'TimeOriginRequired', 409);
  refused(write(a, null, supportOrigin), 'TimeOriginRequired', 409);
  // explicit card origin: I3 must hold, or the row is card-only
  refused(write(a, support, card(f.cardId)), 'TimeOriginRequired', 409);
  expect(row(write(a, linked, card(f.cardId)).ok)).toBe(project(f, linked));
  expect(row(write(a, internal, card(f.cardId)).ok)).toBe(project(f, internal));
  refused(write(a, foreign, card(f.cardId)), 'TimeOriginRequired', 409);
  expect(row(write(a, null, card(f.cardId)).ok)).toBe(project(f, null));
  expect(count('ticket_time_entries')).toBe(before + 6);
  // An internal ticket whose card is missing has no derivable origin.
  const orphan = insert('INSERT INTO tickets(hash,title,user_id,organization_id,status_id,audience,project_card_id,project_id) VALUES ('
    + ["LEFT(REPLACE(UUID(),'-',''),16)", "'Orphan'", a, f.org, '(SELECT MIN(id) FROM statuses)', "'project_internal'", 2147480001, f.a.id].join(',') + ')');
  refused(write(a, orphan, null), 'TimeOriginRequired', 409);
  expect(count('ticket_time_entries')).toBe(before + 6);
});

test('@f01-writer-data unknown or origin keys in data are rejected before any write', async () => {
  const f = await pilot(), a = f.agent.id, support = ticket(f, 'support');
  const before = count('ticket_time_entries');
  for (const smuggled of ["'project_card_id'=>" + f.cardId, "'audience'=>'project_internal'", "'ticket_id'=>1", "'front_id_at_entry'=>1", "'user'=>1"]) {
    refused(write(a, support, null, "['started_at'=>'2026-11-24 09:00:00','duration_minutes'=>5," + smuggled + ']'), 'InvalidArgumentException');
  }
  refused(write(a, support, null, "['duration_minutes'=>5]"), 'InvalidArgumentException');
  refused(write(a, null, card(f.cardId), "['started_at'=>'2026-11-24 09:00:00','ended_at'=>null]"), 'InvalidArgumentException');
  expect(count('ticket_time_entries')).toBe(before);
});

test('@f01-writer-gate card origin requires the card endpoint permissions', async () => {
  const f = await pilot();
  const shared = f.card('Compartilhado'), outsider = f.user('agent', true);
  dbQuery('INSERT INTO project_board_members(board_id,user_id,project_role) VALUES (' + f.a.id + ',' + outsider.id + ",'contributor')");
  const before = count('ticket_time_entries');
  refused(write(f.viewer.id, null, card(shared)), 'DomainException', 403);
  refused(write(outsider.id, null, card(f.cardId)), 'DomainException', 404);
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.can_view_time',false) WHERE id=" + f.agent.id);
  refused(write(f.agent.id, null, card(f.cardId)), 'DomainException', 403);
  dbQuery("UPDATE users SET permissions=JSON_REMOVE(permissions,'$.can_view_time') WHERE id=" + f.agent.id);
  dbQuery('UPDATE project_cards SET is_archived=1 WHERE id=' + f.cardId);
  refused(write(f.agent.id, null, card(f.cardId)), 'DomainException', 403);
  dbQuery('UPDATE project_cards SET is_archived=0 WHERE id=' + f.cardId);
  for (const [field, value] of [['is_archived', 1], ['workspace_enabled', 0]]) {
    dbQuery('UPDATE project_boards SET ' + field + '=' + value + ' WHERE id=' + f.a.id);
    refused(write(f.agent.id, null, card(f.cardId)), 'DomainException', 403);
    dbQuery('UPDATE project_boards SET ' + field + '=' + (1 - value) + ' WHERE id=' + f.a.id);
  }
  refused(write(f.agent.id, null, card(2147480002)), 'DomainException', 404);
  expect(count('ticket_time_entries')).toBe(before);
  expect(row(write(f.agent.id, null, card(f.cardId)).ok)).toBe(project(f, null));
});

test('@f01-writer-rate card-only rows use the board company rate chain', async () => {
  const f = await pilot(), a = f.agent.id;
  dbQuery('UPDATE organizations SET billable_rate=123.45 WHERE id=' + f.org + '; UPDATE users SET cost_rate=17.5 WHERE id=' + a);
  const id = write(a, null, card(f.cardId)).ok;
  const expected = call(a, "get_ticket_effective_billable_rate(['id'=>0,'organization_id'=>" + f.org + '],' + a + ')').ok;
  expect(Number(expected)).toBe(123.45);
  expect(scalar('SELECT CONCAT_WS("|",billable_rate,cost_rate,is_manual,is_billable) FROM ticket_time_entries WHERE id=' + id)).toBe('123.45|17.50|1|1');
  expect(Number(call(a, 'time_entry_billable_rate(null,' + f.a.id + ',' + a + ')').ok)).toBe(123.45);
});

test('@f01-writer-corrections origin keys are immutable and card-only rows are deletable by their author', async () => {
  const f = await pilot(), a = f.agent.id, support = ticket(f, 'support'), other = ticket(f, 'support');
  const supportRow = write(a, support, null).ok, cardOnly = write(a, null, card(f.cardId)).ok;
  const snapshot = ids => dbQuery('SELECT * FROM ticket_time_entries WHERE id IN (' + ids.join(',') + ') ORDER BY id');
  const before = snapshot([supportRow, cardOnly]);
  for (const [id, change] of [[supportRow, "['ticket_id'=>" + other + ']'], [supportRow, "['audience'=>'project_internal']"],
    [cardOnly, "['ticket_id'=>" + support + ']'], [cardOnly, "['front_id_at_entry'=>null]"], [cardOnly, "['project_card_id'=>null,'summary'=>'x']"]]) {
    expect(call(a, 'update_time_entry(' + id + ',' + change + ')').ok).toBe(false);
  }
  expect(snapshot([supportRow, cardOnly])).toBe(before);
  expect(call(a, 'update_time_entry(' + cardOnly + ",['summary'=>'Revisado'])").ok).toBe(true);
  expect(scalar('SELECT summary FROM ticket_time_entries WHERE id=' + cardOnly)).toBe('Revisado');
  expect(call(f.manager.id, 'delete_time_entry(' + cardOnly + ')').ok).toBe(false);
  expect(count('ticket_time_entries WHERE id=' + cardOnly)).toBe(1);
  expect(call(a, 'delete_time_entry(' + cardOnly + ')').ok).toBe(true);
  expect(count('ticket_time_entries WHERE id=' + cardOnly)).toBe(0);
  expect(scalar("SELECT CONCAT_WS('|',card_id,IFNULL(ticket_id,'-'),minutes,front_id_at_entry,actor_id) FROM project_card_history WHERE kind='time_deleted' AND entry_id=" + cardOnly))
    .toBe([f.cardId, '-', 30, f.front, a].join('|'));
});

test('@f01-writer-locks a card-origin write waits for a concurrent board lock', async () => {
  const f = await pilot(), marker = 'writer_gate_' + f.a.id;
  const gate = promisify(execFile)('docker', ['exec', dbContainer, 'mariadb', '-ufoxdesk', '-pfoxpass', 'foxdesk', '-e',
    'START TRANSACTION; SELECT id FROM project_boards WHERE id=' + f.a.id + ' FOR UPDATE; SELECT SLEEP(45) AS ' + marker + '; COMMIT']);
  const gateId = () => scalar("SELECT ID FROM information_schema.PROCESSLIST WHERE INFO='SELECT SLEEP(45) AS " + marker + "'");
  let writer;
  try {
    await expect.poll(gateId).toBeTruthy();
    writer = promisify(execFile)('docker', ['exec', webContainer, 'php', '-r',
      code(f.agent.id, 'time_entry_write(current_user(),null,' + f.agent.id + ',' + span + ',' + card(f.cardId) + ')')]);
    await expect.poll(() => count("information_schema.PROCESSLIST WHERE INFO LIKE '%project_boards%LOCK IN SHARE MODE%' AND INFO NOT LIKE '%PROCESSLIST%'")).toBe(1);
    expect(count('ticket_time_entries WHERE project_card_id=' + f.cardId)).toBe(0);
  } finally {
    const id = gateId();
    if (id) dbQuery('KILL QUERY ' + Number(id));
    await gate.catch(() => {});
  }
  const result = parse((await writer).stdout);
  expect(row(result.ok)).toBe(project(f, null));
});
