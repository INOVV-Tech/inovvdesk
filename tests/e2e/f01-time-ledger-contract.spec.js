// F01-T05: canonical time contract v1 conformance (C1-C12). Seeds through time_entry_write, asserts through time_ledger_*.
const { test, expect } = require('@playwright/test');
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
function ticket(f, audience, card = null, org = f.org) {
  const origin = audience === 'project_internal' ? [card, f.a.id, f.front] : ['NULL', 'NULL', 'NULL'];
  return insert('INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id,audience,project_card_id,project_id,front_id_at_entry) VALUES ('
    + ["LEFT(REPLACE(UUID(),'-',''),16)", sql(f.name + audience), f.agent.id, f.agent.id, org || 'NULL', '(SELECT MIN(id) FROM statuses)', sql(audience), ...origin].join(',') + ')');
}
const link = (card, id) => dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + card + ',' + id + ')');
const b64 = value => "json_decode(base64_decode('" + Buffer.from(JSON.stringify(value)).toString('base64') + "'),true)";
// reader: user id, or null for the public/client reader.
function run(reader, expr) {
  const who = reader === null ? '$reader=null;' : '$_SESSION["user_id"]=' + reader + '; $reader=current_user();';
  const out = php(boot + who + ' try { echo json_encode(["ok"=>' + expr + ']); } catch (Throwable $e) { echo json_encode(["error"=>get_class($e),"code"=>$e->getCode()]); }');
  return JSON.parse(out.trim().split('\n').pop());
}
const query = (reader, filter) => run(reader, 'time_ledger_query($reader,' + b64(filter) + ')');
const totals = (reader, filter, group = []) => run(reader, 'time_ledger_totals($reader,' + b64(filter) + ',' + b64(group) + ')');
const write = (actor, ticketId, origin, started = '2026-11-24 09:00:00', minutes = 30) => {
  const end = new Date(Date.parse(started.replace(' ', 'T') + 'Z') + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const data = "['started_at'=>'" + started + "','ended_at'=>'" + end + "','duration_minutes'=>" + minutes + ']';
  const r = run(actor, 'time_entry_write($reader,' + (ticketId ?? 'null') + ',' + actor + ',' + data + ',' + (origin ?? 'null') + ')');
  expect(r.ok, JSON.stringify(r)).toBeGreaterThan(0);
  return r.ok;
};
const card = id => "['audience'=>'project_internal','project_card_id'=>" + id + ']';
const sum = rows => rows.reduce((s, r) => s + r.minutes, 0);
const ids = rows => rows.map(r => r.id).sort((a, b) => a - b);

test('@f01-c1 count-once across project, ticket and card groupings', async () => {
  const f = await pilot(), a = f.agent.id, second = f.card('Segunda'), s = ticket(f, 'support');
  link(f.cardId, s); link(second, s);
  write(a, s, card(f.cardId), '2026-11-24 09:00:00', 10);
  write(a, s, card(second), '2026-11-24 10:00:00', 20);
  write(a, s, null, '2026-11-24 11:00:00', 40);
  const filter = { ticket_ids: [s] };
  const [all] = totals(f.adminId, filter).ok;
  expect(all).toMatchObject({ minutes: 70, billable_minutes: 70, entries: 3 });
  for (const group of [['project'], ['ticket'], ['card'], ['organization', 'user'], ['front', 'day']]) {
    const rows = totals(f.adminId, filter, group).ok;
    expect(sum(rows), group.join()).toBe(70);
    expect(rows.reduce((n, r) => n + r.entries, 0)).toBe(3);
  }
  expect(totals(f.adminId, filter, ['card']).ok.map(r => [r.project_card_id, r.minutes])).toEqual([[null, 40], [f.cardId, 10], [second, 20]]);
  expect(query(f.adminId, filter).ok).toHaveLength(3);
});

test('@f01-c2 identity: a card-only entry keeps its id when it joins the ticket', async () => {
  const f = await pilot(), a = f.agent.id;
  const x = write(a, null, card(f.cardId), '2026-11-24 09:00:00', 25);
  const before = query(f.adminId, { card_ids: [f.cardId] }).ok;
  expect(before.map(r => [r.id, r.ticket_id])).toEqual([[x, null]]);
  const minutes = totals(f.adminId, { card_ids: [f.cardId] }).ok[0].minutes;
  const t = ticket(f, 'project_internal', f.cardId);
  // Completion association is one in-place UPDATE (F01-T06 project_card_associate_entries).
  dbQuery('UPDATE ticket_time_entries SET ticket_id=' + t + ' WHERE project_card_id=' + f.cardId + ' AND ticket_id IS NULL');
  const after = query(f.adminId, { card_ids: [f.cardId] }).ok;
  expect(after.map(r => [r.id, r.ticket_id])).toEqual([[x, t]]);
  expect({ ...after[0], ticket_id: null }).toEqual(before[0]);
  expect(totals(f.adminId, { card_ids: [f.cardId] }).ok[0].minutes).toBe(minutes);
});

test('@f01-c3 authorization: public reader, restricted fronts and ticket scope', async () => {
  const f = await pilot(), a = f.agent.id, s = ticket(f, 'support');
  const outsider = f.user('agent', true);
  dbQuery('INSERT INTO project_board_members(board_id,user_id,project_role) VALUES (' + f.a.id + ',' + outsider.id + ",'contributor')");
  const own = write(a, s, null), other = write(f.adminId, s, null);
  const project = write(a, null, card(f.cardId));
  const managerRow = write(f.manager.id, null, card(f.cardId));
  // Public reader: support rows only, project rows never.
  expect(ids(query(null, { organization_ids: [f.org] }).ok)).toEqual([own, other]);
  expect(query(null, { ticket_ids: [s], audience: 'project_internal' }).ok.every(r => r.audience === 'support')).toBe(true);
  // Without access to the restricted front, its rows are invisible.
  expect(query(outsider.id, { card_ids: [f.cardId] }).ok).toEqual([]);
  expect(totals(outsider.id, { card_ids: [f.cardId] }).ok[0].minutes).toBe(0);
  // ticket_scope=own: own support rows plus authorized project rows.
  expect(ids(query(a, { organization_ids: [f.org] }).ok)).toEqual([own, project, managerRow].sort((x, y) => x - y));
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.ticket_scope','all') WHERE id=" + a);
  expect(ids(query(a, { organization_ids: [f.org] }).ok)).toEqual([own, other, project, managerRow].sort((x, y) => x - y));
  expect(ids(query(f.adminId, { organization_ids: [f.org] }).ok)).toEqual([own, other, project, managerRow].sort((x, y) => x - y));
});

test('@f01-c4 errors: strict filters and groupings, never unscoped', async () => {
  const f = await pilot();
  write(f.agent.id, null, card(f.cardId));
  for (const [reader, filter, group] of [
    [f.adminId, { projects: [1] }, null], [f.adminId, {}, ['minute']], [f.adminId, {}, ['user', 'user']],
    [f.adminId, { from: '2026-02-30' }, null], [f.adminId, { from: '2026-11-25', to: '2026-11-24' }, null],
    [f.adminId, { audience: 'internal' }, null], [f.adminId, { project_ids: [0] }, null], [f.adminId, { project_ids: 3 }, null],
    [null, {}, null], [f.client.id, { user_ids: [1] }, null], [null, { ticket_ids: [] }, null],
    [f.adminId, { limit: 0 }, null], [f.adminId, { limit: 10001 }, null], [f.adminId, { include_unticketed: 'no' }, null]
  ]) {
    const r = group ? totals(reader, filter, group) : query(reader, filter);
    expect(r.error, JSON.stringify([filter, group])).toBe('InvalidArgumentException');
  }
  expect(totals(f.adminId, { limit: 5 }).error).toBe('InvalidArgumentException');
  expect(query(f.adminId, { project_ids: [] }).ok).toEqual([]);
  expect(totals(f.adminId, { card_ids: [] }).ok).toEqual([{ minutes: 0, billable_minutes: 0, entries: 0 }]);
  expect(totals(f.adminId, { card_ids: [] }, ['card']).ok).toEqual([]);
});

test('@f01-c5 dates: the to-day is inclusive and day grouping uses the stored date', async () => {
  const f = await pilot(), a = f.agent.id;
  const late = write(a, null, card(f.cardId), '2026-11-24 23:59:00', 5);
  const next = write(a, null, card(f.cardId), '2026-11-25 00:00:00', 7);
  expect(ids(query(f.adminId, { card_ids: [f.cardId], from: '2026-11-24', to: '2026-11-24' }).ok)).toEqual([late]);
  expect(ids(query(f.adminId, { card_ids: [f.cardId], from: '2026-11-25' }).ok)).toEqual([next]);
  expect(totals(f.adminId, { card_ids: [f.cardId] }, ['day']).ok.map(r => [r.worked_date, r.minutes])).toEqual([['2026-11-24', 5], ['2026-11-25', 7]]);
  expect(query(f.adminId, { card_ids: [f.cardId] }).ok.map(r => r.worked_date)).toEqual(['2026-11-24', '2026-11-25']);
});

test('@f01-c6-c7 legacy support rows and effective organization', async () => {
  const f = await pilot(), a = f.agent.id;
  const other = insert('INSERT INTO organizations (name) VALUES (' + sql(f.name + 'Outra') + ')');
  const s = ticket(f, 'support', null, other), internal = ticket(f, 'project_internal', f.cardId);
  const legacy = write(a, s, null);
  // A pre-F01 D2-shaped row: support audience on an internal ticket (the writer would not create it).
  const d2 = insert("INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,ended_at,duration_minutes,audience) VALUES ("
    + internal + ',' + a + ",'2026-11-24 12:00:00','2026-11-24 12:10:00',10,'support')");
  const cardOnly = write(a, null, card(f.cardId), '2026-11-24 13:00:00', 15);
  expect(totals(f.adminId, { ticket_ids: [s] }, ['organization']).ok).toEqual([{ organization_id: other, minutes: 30, billable_minutes: 30, entries: 1 }]);
  const rows = query(f.adminId, { ticket_ids: [s, internal] }).ok;
  expect(rows.find(r => r.id === legacy)).toMatchObject({ project_id: null, project_card_id: null, organization_id: other, audience: 'support' });
  expect(rows.find(r => r.id === d2)).toMatchObject({ project_card_id: null, project_id: null, audience: 'support', organization_id: f.org });
  expect(ids(query(f.adminId, { card_ids: [f.cardId] }).ok)).toEqual([cardOnly]);
  // C7: a card-only row reports the board's organization.
  expect(query(f.adminId, { card_ids: [f.cardId] }).ok[0]).toMatchObject({ ticket_id: null, organization_id: f.org, project_id: f.a.id, front_id_at_entry: f.front });
  expect(ids(query(f.adminId, { organization_ids: [f.org], project_ids: [f.a.id] }).ok)).toEqual([cardOnly]);
});

test('@f01-c8 unticketed rows and rate columns are opt-in switches', async () => {
  const f = await pilot(), a = f.agent.id, internal = ticket(f, 'project_internal', f.cardId);
  link(f.cardId, internal);
  const cardOnly = write(a, null, card(f.cardId)), ticketed = write(a, internal, null);
  expect(ids(query(f.adminId, { card_ids: [f.cardId] }).ok)).toEqual([cardOnly, ticketed]);
  expect(ids(query(f.adminId, { card_ids: [f.cardId], include_unticketed: false }).ok)).toEqual([ticketed]);
  expect(totals(f.adminId, { card_ids: [f.cardId], include_unticketed: false }).ok[0].entries).toBe(1);
  const plain = query(f.adminId, { card_ids: [f.cardId] }).ok[0];
  expect(Object.keys(plain).sort()).toEqual(['audience', 'duration_minutes', 'ended_at', 'front_id_at_entry', 'id', 'is_billable', 'is_manual',
    'organization_id', 'project_card_id', 'project_id', 'started_at', 'summary', 'ticket_id', 'user_id', 'worked_date']);
  const rated = query(f.adminId, { card_ids: [f.cardId], with_rates: true }).ok[0];
  expect(typeof rated.billable_rate).toBe('number');
  expect(typeof rated.cost_rate).toBe('number');
});

test('@f01-c9 writer rejections', async () => {
  const f = await pilot(), a = f.agent.id, s = ticket(f, 'support'), internal = ticket(f, 'project_internal', f.cardId);
  const call = (t, origin, data) => run(a, 'time_entry_write($reader,' + t + ',' + a + ',' + data + ',' + origin + ')');
  const data = "['started_at'=>'2026-11-24 09:00:00','ended_at'=>'2026-11-24 09:10:00','duration_minutes'=>10";
  expect(call(s, 'null', data + ",'project_card_id'=>" + f.cardId + ']').error).toBe('InvalidArgumentException');
  expect(call(internal, "['audience'=>'support']", data + ']')).toEqual({ error: 'TimeOriginRequired', code: 409 });
  expect(call(s, card(f.cardId), data + ']')).toEqual({ error: 'TimeOriginRequired', code: 409 });
  expect(count('ticket_time_entries WHERE ticket_id IN (' + s + ',' + internal + ')')).toBe(0);
});

test('@f01-c10 schema and origin integrity', async () => {
  const f = await pilot();
  write(f.agent.id, null, card(f.cardId));
  const v = run(f.adminId, 'time_entry_origin_violations()').ok;
  expect({ V1: v.V1, V2: v.V2, V3: v.V3, V4: v.V4, V5: v.V5 }).toEqual({ V1: 0, V2: 0, V3: 0, V4: 0, V5: 0 });
  for (const name of ['chk_tte_origin', 'fk_tte_project_card']) {
    expect(count("information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries' AND CONSTRAINT_NAME=" + sql(name))).toBe(1);
  }
});

test('@f01-c11 canonical duration: live running timers and baseline report minutes', async () => {
  const f = await pilot(), a = f.agent.id, s = ticket(f, 'support');
  const closed = [write(a, s, null, '2026-11-24 08:00:00', 25), write(a, s, null, '2026-11-24 10:00:00', 35)];
  // Running timer started 7 minutes ago (database clock, as NOW() drives the live duration):
  // ledger minutes equal sql_timer_duration_minutes() in the same request.
  const live = run(a, "(function($reader){ $start=db_fetch_one('SELECT NOW() - INTERVAL 7 MINUTE AS s')['s']; $id=time_entry_write($reader," + s + ',' + a
    + ",['started_at'=>$start,'ended_at'=>null,'source'=>'timer']);"
    + " $rows=time_ledger_query($reader,['ticket_ids'=>[" + s + "]]); $row=array_values(array_filter($rows,fn($r)=>$r['id']===$id))[0];"
    + " $sql=(int)db_fetch_one('SELECT '.sql_timer_duration_minutes('e.').' AS m FROM ticket_time_entries e WHERE e.id=?',[$id])['m'];"
    + " return ['ledger'=>$row['duration_minutes'],'sql'=>$sql,'ended'=>$row['ended_at']]; })($reader)").ok;
  expect(live.ended).toBeNull();
  expect(live.ledger).toBe(live.sql);
  expect(live.ledger).toBeGreaterThanOrEqual(7);
  expect(live.ledger).toBeLessThanOrEqual(8);
  dbQuery('UPDATE ticket_time_entries SET ended_at=started_at, duration_minutes=0 WHERE ticket_id=' + s + ' AND ended_at IS NULL');
  // Support-only fixture: per-row minutes equal the staff report's.
  const report = run(a, 'report_query_time_entries(["selected_orgs"=>[' + f.org + '],"range_start"=>"2026-11-24 00:00:00","range_end"=>"2026-11-24 23:59:59"],$reader,true,1)').ok;
  const reported = Object.fromEntries(report.entries.filter(e => closed.includes(Number(e.id))).map(e => [Number(e.id), Number(e.actual_minutes)]));
  const ledger = Object.fromEntries(query(a, { ticket_ids: [s], from: '2026-11-24', to: '2026-11-24' }).ok.map(r => [r.id, r.duration_minutes]));
  expect(ledger).toEqual(reported);
  expect(ledger).toEqual({ [closed[0]]: 25, [closed[1]]: 35 });
});

test('@f01-c12 paging, order and half-open datetime bounds', async () => {
  const f = await pilot(), a = f.agent.id;
  const rows = ['2026-11-24 08:00:00', '2026-11-24 09:00:00', '2026-11-24 10:00:00'].map(t => write(a, null, card(f.cardId), t, 10));
  expect(query(f.adminId, { card_ids: [f.cardId], order: 'desc', limit: 2 }).ok.map(r => r.id)).toEqual([rows[2], rows[1]]);
  expect(query(f.adminId, { card_ids: [f.cardId], order: 'desc', limit: 2, offset: 2 }).ok.map(r => r.id)).toEqual([rows[0]]);
  expect(query(f.adminId, { card_ids: [f.cardId] }).ok.map(r => r.id)).toEqual(rows);
  expect(ids(query(f.adminId, { card_ids: [f.cardId], started_from: '2026-11-24 09:00:00', started_before: '2026-11-24 10:00:00' }).ok)).toEqual([rows[1]]);
  expect(totals(f.adminId, { card_ids: [f.cardId], started_from: '2026-11-24 09:00:00' }).ok[0].minutes).toBe(20);
  expect(query(f.adminId, { card_ids: [f.cardId], from: '2026-11-24', started_before: '2026-11-25 00:00:00' }).error).toBe('InvalidArgumentException');
  expect(query(f.adminId, { card_ids: [f.cardId], order: 'sideways' }).error).toBe('InvalidArgumentException');
});
