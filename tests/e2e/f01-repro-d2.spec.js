// F01-T02: D2 reproduction. Generic ticket time paths on an internal ticket must keep the card origin.
// The internal ticket and its active link are seeded through the DB, mirroring create_ticket origin columns,
// so this spec does not depend on how D01 creates internal tickets.
const { test, expect, request } = require('@playwright/test');
const crypto = require('crypto');
const { baseURL } = require('./env');
const { dbQuery } = require('./helpers');
const { fixture, session, enabled, access, associate, insert, scalar, sql } = require('./project-workspace-fixtures');
// Files run alphabetically on one shared install, and @pw001 (project-workspace-access) needs no pilot data before it.
test.afterAll(() => dbQuery(`UPDATE project_boards SET workspace_enabled=0; DELETE FROM project_blockers; DELETE FROM project_documents;
  UPDATE project_cards SET front_id=NULL, delivery_id=NULL; DELETE FROM project_deliveries; DELETE FROM project_fronts`));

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
  f.writer = await as(f.agent);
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
function internal(f) {
  const id = ticket(f, 'project_internal', f.cardId);
  dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + f.cardId + ',' + id + ')');
  return id;
}
function bearer(f) {
  const token = 'f01-d2-' + crypto.randomUUID();
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  dbQuery(`INSERT INTO api_tokens (user_id,name,token_hash,token_prefix,is_active,created_at)
    VALUES (${f.agent.id},'F01 D2',${sql(hash)},${sql(token.slice(0, 10))},1,NOW())`);
  return request.newContext({ baseURL, extraHTTPHeaders: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
}
const origin = id => scalar("SELECT CONCAT_WS('|',audience,IFNULL(project_card_id,'-'),IFNULL(project_id,'-'),IFNULL(front_id_at_entry,'-')) FROM ticket_time_entries WHERE ticket_id="
  + id + ' ORDER BY id DESC LIMIT 1');
const expected = f => ['project_internal', f.cardId, f.a.id, f.front].join('|');
const form = (s, id, fields) => s.r.post('/index.php?page=ticket&id=' + id, { form: { csrf_token: s.csrf, ...fields }, maxRedirects: 0 });
const ajax = (s, action, fields) => s.r.post('/index.php?page=api&action=' + action, {
  form: { csrf_token: s.csrf, ...fields }, headers: { 'X-CSRF-Token': s.csrf } });
async function ok(response) {
  expect(response.status(), await response.text()).toBeLessThan(400);
}

test('@f01-d2-start-timer generic start-timer on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await ajax(f.writer, 'start-timer', { ticket_id: String(id) }));
  expect(origin(id)).toBe(expected(f));
  await ok(await ajax(f.writer, 'stop-timer', { ticket_id: String(id) }));
});

test('@f01-d2-quick-log-time quick-log-time on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await ajax(f.writer, 'quick-log-time', { ticket_id: String(id), duration_minutes: '15' }));
  expect(origin(id)).toBe(expected(f));
});

test('@f01-d2-ticket-form-timer ticket page timer on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await form(f.writer, id, { start_timer: '1' }));
  expect(origin(id)).toBe(expected(f));
  await ok(await form(f.writer, id, { stop_timer_now: '1' }));
});

test('@f01-d2-ticket-form-manual ticket page manual time with a comment keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await form(f.writer, id, { add_comment: '1', comment: 'Trabalho', manual_duration_minutes: '20' }));
  expect(origin(id)).toBe(expected(f));
});

test('@f01-d2-app-log-time app-log-time on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await f.writer.post('app-log-time', { ticket_id: id, duration_minutes: 10 }));
  expect(origin(id)).toBe(expected(f));
});

test('@f01-d2-app-timer app-ticket-timer-action start on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await f.writer.post('app-ticket-timer-action', { ticket_id: id, action: 'start' }));
  expect(origin(id)).toBe(expected(f));
  await ok(await f.writer.post('app-ticket-timer-action', { ticket_id: id, action: 'stop' }));
});

test('@f01-d2-agent-log-time agent-log-time on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f), api = await bearer(f);
  try {
    await ok(await api.post('/index.php?page=api&action=agent-log-time', { data: { ticket_id: id, duration_minutes: 12 } }));
  } finally { await api.dispose(); }
  expect(origin(id)).toBe(expected(f));
});

test('@f01-d2-agent-comment agent-add-comment with time on an internal ticket keeps the card origin', async () => {
  const f = await pilot(), id = internal(f), api = await bearer(f);
  try {
    await ok(await api.post('/index.php?page=api&action=agent-add-comment', { data: { ticket_id: id, content: 'Nota', is_internal: 1, duration_minutes: 8 } }));
  } finally { await api.dispose(); }
  expect(origin(id)).toBe(expected(f));
});

test('@f01-d2-completion generic hours on the internal ticket satisfy completion without a reason', async () => {
  const f = await pilot(), id = internal(f);
  await ok(await ajax(f.writer, 'quick-log-time', { ticket_id: String(id), duration_minutes: '15' }));
  const r = await f.writer.post('project-card-move', { card_id: f.cardId, to_list_id: f.a.done, order: [] });
  expect(r.status(), await r.text()).toBe(200);
});

test('@f01-d2-guard a support ticket linked to two cards keeps support origin on generic time', async () => {
  const f = await pilot(), id = ticket(f, 'support'), second = f.card('Segunda');
  for (const card of [f.cardId, second]) dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + card + ',' + id + ')');
  await ok(await ajax(f.writer, 'quick-log-time', { ticket_id: String(id), duration_minutes: '15' }));
  expect(origin(id)).toBe('support|-|-|-');
});
