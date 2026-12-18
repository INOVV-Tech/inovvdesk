// INT-T02: cross-feature behavioral proofs on the integrated branch (F01 time lifecycle + F03 org/RBAC/aggregation).
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, dbQuery, phpAs, organization, agent, root, team, card, restrictedFront, internalTicket, supportTicket, language, count, scalar, sql } = F;

const tracked = [];
const track = f => { tracked.push(f); return f; };
const ids = query => F.lines(dbQuery(query)).filter(Boolean).map(Number);
const period = { from: '2026-11-01', to: '2026-11-30' };
const b64 = value => "json_decode(base64_decode('" + Buffer.from(JSON.stringify(value)).toString('base64') + "'),true)";

// Removes every row this spec created (all names carry the fixture prefix) and fails loudly if something is left behind.
test.afterAll(() => {
  if (!tracked.length) return;
  const names = tracked.map(f => f.name), list = a => a.length ? a.join(',') : '0';
  const like = (column, suffix = '') => names.map(n => `${column} LIKE ${sql(n + suffix + '%')}`).join(' OR ');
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

// ---- shared helpers -------------------------------------------------------------------------------------------

const grant = (org, user) => phpAs(0, `$admin = db_fetch_one("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1");
  echo json_encode(project_set_executive_access(${org}, ${user.id}, true, $admin));`);

// Closed entry through the canonical writer as admin (card-only when cardId is given without a ticket).
function write(f, ticketId, cardId, minutes, worker, day = '2026-11-10') {
  const origin = cardId ? "['audience'=>'project_internal','project_card_id'=>" + cardId + ']' : 'null';
  const end = new Date(Date.parse(day + 'T09:00:00Z') + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const out = phpAs(f.adminId, `echo json_encode(time_entry_write(current_user(), ${ticketId || 'null'}, ${worker.id},
    ['started_at'=>'${day} 09:00:00','ended_at'=>'${end}','duration_minutes'=>${minutes}], ${origin}));`);
  expect(out).toBeGreaterThan(0);
  return out;
}

// Service totals as a user; exceptions come back as {error, code}.
function hours(user, level, id, group = [], filter = period) {
  return phpAs(user.id, `try { echo json_encode(project_hierarchy_time_totals(current_user(), '${level}', ${id}, ${b64(filter)}, ${b64(group)})); }
    catch (Throwable $e) { echo json_encode(['error'=>get_class($e),'code'=>$e->getCode()]); }`);
}
const minutes = (...args) => hours(...args).minutes;
const sum = result => result.rows.reduce((total, row) => total + row.minutes, 0);

async function signIn(crew, people) {
  const out = {};
  for (const [key, person] of Object.entries(people)) out[key] = await crew.as(person);
  return out;
}

// ---- proof 1: writer gate parity ------------------------------------------------------------------------------

test('@int-1 generic time writers on a project_internal ticket succeed exactly when project_can_contribute_internal_ticket', async () => {
  const f = track(fixture()), crew = F.actors();
  const mk = () => agent(f, [f.org], { ticket_scope: 'all' });
  const P = { viewer: mk(), contributor: mk(), teamManager: mk(), rootManager: mk(), executive: mk(), contributorOutsideFront: mk(), client: f.client };
  const rootBoard = root(f, ' Root', f.org, { manager: [P.rootManager] });
  const teamBoard = team(f, rootBoard, ' Team', { manager: [P.teamManager], contributor: [P.contributor, P.contributorOutsideFront], viewer: [P.viewer] });
  const secret = restrictedFront(teamBoard, f.name + ' Secret', [P.contributor]);
  const open = internalTicket(f, teamBoard, card(f, teamBoard, ' Open card'), null, ' Open internal');
  const closed = internalTicket(f, teamBoard, card(f, teamBoard, ' Secret card', secret), secret, ' Secret internal');
  grant(f.org, P.executive);
  language(Object.values(P).filter(p => p !== f.client));
  const s = await signIn(crew, { ...P, admin: undefined });
  const people = { ...P, admin: { id: f.adminId } };

  const writers = {
    'start-timer': (a, t) => F.ticketApi(a, 'start-timer', { ticket_id: String(t) }),
    'quick-log-time': (a, t) => F.ticketApi(a, 'quick-log-time', { ticket_id: String(t), duration_minutes: '5' }),
    'ticket-form-manual': (a, t) => a.r.post('/index.php?page=ticket&id=' + t, { maxRedirects: 0,
      form: { csrf_token: a.csrf, add_comment: '1', comment: 'int-1 manual', manual_duration_minutes: '7' } }),
    'app-log-time': (a, t) => a.post('app-log-time', { ticket_id: t, duration_minutes: 6 }),
    'agent-log-time': (a, t) => a.post('agent-log-time', { ticket_id: t, duration_minutes: 4 })
  };
  const predicate = (who, t) => phpAs(who.id, `echo json_encode(project_can_contribute_internal_ticket(
    db_fetch_one('SELECT * FROM tickets WHERE id=?', [${t}]), current_user()));`);
  const table = [], mismatches = [];
  try {
    for (const [ticket, label] of [[open, 'open front'], [closed, 'restricted front']]) {
      for (const [name, who] of Object.entries(people)) {
        const allowed = predicate(who, ticket);
        table.push(`${label} / ${name}: predicate=${allowed}`);
        for (const [writer, call] of Object.entries(writers)) {
          const response = await call(s[name], ticket);
          const rows = count('ticket_time_entries WHERE ticket_id=' + ticket);
          dbQuery('DELETE FROM ticket_time_entries WHERE ticket_id=' + ticket);
          const succeeded = response.status() < 400 && rows > 0; // the form always redirects (302)
          table.push(`  ${writer}: status=${response.status()} rows=${rows}`);
          if (succeeded !== allowed) mismatches.push(`${label} / ${name} / ${writer}: predicate=${allowed} status=${response.status()} rows=${rows}`);
          // A refused write leaves no row. API writers answer an error status (the form always redirects).
          if (!allowed) {
            expect(rows, `${label}/${name}/${writer}`).toBe(0);
            if (writer !== 'ticket-form-manual') expect([401, 403, 404, 409, 500], `${label}/${name}/${writer}`).toContain(response.status());
          }
        }
      }
    }
  } finally { await crew.dispose(); }
  console.log(table.join('\n'));
  expect(mismatches, mismatches.join('\n')).toEqual([]);
  // Sanity: the predicate itself matches the product rules (read-only roles are denied, contributors and managers allowed).
  const verdict = Object.fromEntries(Object.entries(people).map(([name, who]) => [name, predicate(who, open)]));
  expect(verdict).toEqual({ viewer: false, contributor: true, teamManager: true, rootManager: false, executive: false,
    contributorOutsideFront: true, client: false, admin: true });
  expect(predicate(P.contributorOutsideFront, closed)).toBe(false);
  expect(predicate(P.contributor, closed)).toBe(true);
});

// ---- proof 2: executive hours only through the reader ---------------------------------------------------------

test('@int-2 executive hours: own organization project hours, never another organization; grant without membership sees nothing', async () => {
  const f = track(fixture());
  f.o2 = organization(f.name + ' O2');
  const worker = agent(f, [f.org, f.o2], { ticket_scope: 'all' });
  const exec = agent(f, [f.org], { ticket_scope: 'all' }), execOwn = agent(f, [f.org], { ticket_scope: 'own' });
  const front = agent(f, [f.org], { ticket_scope: 'all' }), ghost = agent(f, [f.o2], { ticket_scope: 'all' });
  const root1 = root(f, ' Root1', f.org, { contributor: [worker] }), team1 = team(f, root1, ' Team1', { contributor: [worker, front] });
  const root2 = root(f, ' Root2', f.o2, { contributor: [worker] }), team2 = team(f, root2, ' Team2', { contributor: [worker] });
  const secret = restrictedFront(team1, f.name + ' Secret', [front, worker]);
  write(f, null, card(f, team1, ' O1 team card'), 10, worker);
  write(f, null, card(f, team1, ' O1 secret card', secret), 20, worker);
  write(f, null, card(f, team2, ' O2 team card'), 40, worker);
  write(f, supportTicket(f, f.org, ' Support O1'), null, 80, worker);
  write(f, supportTicket(f, f.o2, ' Support O2'), null, 160, worker);
  grant(f.org, exec); grant(f.org, execOwn);
  // Grant without membership: row inserted directly (the service refuses non-members), agent belongs to O2 only.
  dbQuery(`INSERT INTO organization_executive_access (organization_id,user_id) VALUES (${f.org},${ghost.id})`);
  language([worker, exec, execOwn, front, ghost]);
  const by = r => Object.fromEntries(r.rows.map(row => [row.project_id ?? 'support', row.minutes]));

  // Executive O1: team hours without the restricted front (10), O1 support (80), nothing from O2.
  const org1 = hours(exec, 'organization', f.org, ['project']);
  expect(by(org1)).toEqual({ support: 80, [team1.id]: 10 });
  expect(org1.minutes).toBe(90);
  expect(sum(org1)).toBe(org1.minutes);
  expect(hours(exec, 'organization', f.o2)).toEqual({ error: 'DomainException', code: 403 });
  for (const [level, board] of [['project', root2], ['team', team2]]) {
    const other = hours(exec, level, board.id);
    expect(other.error ? [403, 404] : [0]).toContain(other.error ? other.code : other.minutes);
  }
  // The raw reader agrees: O2 project work, unticketed included, never reaches the executive.
  const raw = filter => phpAs(exec.id, `echo json_encode(time_ledger_totals(current_user(), ${b64({ ...filter, include_unticketed: true })}, []));`);
  expect(raw({ project_ids: [root2.id, team2.id] })[0].minutes).toBe(0);
  // Support hours stay within ticket_scope: 'own' executive sees no one else's support time.
  expect(minutes(execOwn, 'organization', f.org)).toBe(10);
  // Grant without membership: no overview right, no project hours, no effective organization.
  expect(phpAs(ghost.id, 'echo json_encode(project_executive_organization_ids(current_user()));')).toEqual([]);
  expect(hours(ghost, 'organization', f.org)).toEqual({ error: 'DomainException', code: 403 });
  for (const [level, board] of [['project', root1], ['team', team1]]) {
    const seen = hours(ghost, level, board.id);
    expect(seen.error ? [403, 404] : [0]).toContain(seen.error ? seen.code : seen.minutes);
  }
  expect(phpAs(ghost.id, `echo json_encode(time_ledger_totals(current_user(), ${b64({ project_ids: [root1.id, team1.id], include_unticketed: true })}, []));`)[0].minutes).toBe(0);
  // Front member of the restricted front reads it; admin reads everything of O1 and O2 separately.
  expect(minutes(front, 'team', team1.id)).toBe(30);
  expect([minutes({ id: f.adminId }, 'organization', f.org), minutes({ id: f.adminId }, 'organization', f.o2)]).toEqual([110, 200]);
});

// ---- proofs 3 and 4: count once across the hierarchy, completion --------------------------------------------

function hierarchy() {
  const f = track(fixture());
  const worker = agent(f, [f.org], { ticket_scope: 'all' }), rootManager = agent(f, [f.org], { ticket_scope: 'all' });
  const exec = agent(f, [f.org], { ticket_scope: 'all' }), member = agent(f, [f.org], { ticket_scope: 'all' });
  const rootBoard = root(f, ' Root', f.org, { manager: [rootManager] });
  const teamBoard = team(f, rootBoard, ' Team', { contributor: [worker, member] });
  const shared = F.insert(`INSERT INTO project_fronts (board_id,name,visibility) VALUES (${teamBoard.id},${sql(f.name + ' Open')},'shared')`);
  const secret = restrictedFront(teamBoard, f.name + ' Secret', [member, worker]);
  grant(f.org, exec);
  language([worker, rootManager, exec, member]);
  Object.assign(f, { worker, rootManager, exec, member, rootBoard, teamBoard, shared, secret });
  return f;
}

// Totals of every reader at every level, plus the group sums that must equal each total.
function snapshot(f) {
  const admin = { id: f.adminId }, out = {};
  const level = (key, user, lvl, id, groups) => {
    const total = hours(user, lvl, id);
    out[key] = [total.minutes, total.entries];
    for (const group of groups) expect(sum(hours(user, lvl, id, [group])), `${key} grouped by ${group}`).toBe(total.minutes);
  };
  const groups = ['project', 'card', 'ticket', 'front', 'day', 'user'];
  level('admin team', admin, 'team', f.teamBoard.id, groups);
  level('admin root', admin, 'project', f.rootBoard.id, groups);
  level('admin org', admin, 'organization', f.org, groups);
  level('member team', f.member, 'team', f.teamBoard.id, groups);
  level('member root', f.member, 'project', f.rootBoard.id, groups);
  level('rootManager team', f.rootManager, 'team', f.teamBoard.id, groups);
  level('rootManager root', f.rootManager, 'project', f.rootBoard.id, groups);
  level('exec root', f.exec, 'project', f.rootBoard.id, groups);
  level('exec org', f.exec, 'organization', f.org, groups);
  return out;
}

// One card, two fronts (shared 10 then restricted 20, both card-only): visible total 30 for admin/front member, 10 otherwise.
const expectedTotals = {
  'admin team': [30, 2], 'admin root': [30, 2], 'admin org': [30, 2],
  'member team': [30, 2], 'member root': [30, 2],
  'rootManager team': [10, 1], 'rootManager root': [10, 1],
  'exec root': [10, 1], 'exec org': [10, 1]
};

test('@int-3 one card counts once at team, root and organization before and after completion; restricted front hidden from root manager and executive', async () => {
  const f = hierarchy(), crew = F.actors();
  const cardId = card(f, f.teamBoard, ' Counted card', f.shared);
  const first = write(f, null, cardId, 10, f.worker);
  dbQuery(`UPDATE project_cards SET front_id=${f.secret} WHERE id=${cardId}`);
  const second = write(f, null, cardId, 20, f.worker);
  const rowsOf = () => dbQuery(`SELECT id,user_id,started_at,duration_minutes,audience,project_card_id,project_id,IFNULL(front_id_at_entry,'-')
    FROM ticket_time_entries WHERE project_card_id=${cardId} ORDER BY id`);
  expect(ids(`SELECT id FROM ticket_time_entries WHERE project_card_id=${cardId} ORDER BY id`)).toEqual([first, second]);
  const before = snapshot(f), rowsBefore = rowsOf();
  expect(before).toEqual(expectedTotals);
  expect(count('tickets WHERE project_card_id=' + cardId)).toBe(0);

  // Complete through the product endpoint (admin may complete; the move associates every card-only row, UC-2/UC-4).
  const admin = await crew.as();
  try {
    const response = await admin.post('project-card-move', { card_id: cardId, to_list_id: f.teamBoard.done, order: [cardId] });
    expect(response.status(), await response.text()).toBe(200);
  } finally { await crew.dispose(); }
  const ticket = ids(`SELECT id FROM tickets WHERE project_card_id=${cardId}`);
  expect(ticket).toHaveLength(1);
  expect(ids(`SELECT id FROM ticket_time_entries WHERE project_card_id=${cardId} ORDER BY id`)).toEqual([first, second]);
  expect(ids(`SELECT DISTINCT ticket_id FROM ticket_time_entries WHERE project_card_id=${cardId}`)).toEqual(ticket);
  // Only ticket_id changed: same ids, minutes, users, dates, origin and front snapshot.
  expect(rowsOf()).toBe(rowsBefore);
  expect(snapshot(f)).toEqual(before);
  // The ticketed rows are grouped under the ticket; nothing left unticketed.
  const byTicket = hours({ id: f.adminId }, 'team', f.teamBoard.id, ['ticket']);
  expect(Object.fromEntries(byTicket.rows.map(r => [r.ticket_id, r.minutes]))).toEqual({ [ticket[0]]: 30 });
});

test('@int-4 completing a card with zero hours creates a ticket and changes no total', async () => {
  const f = hierarchy(), crew = F.actors();
  const counted = card(f, f.teamBoard, ' Has hours', f.shared);
  write(f, null, counted, 10, f.worker);
  const empty = card(f, f.teamBoard, ' Zero hours', f.shared);
  const before = snapshot(f), entriesBefore = count('ticket_time_entries WHERE project_id=' + f.teamBoard.id);
  expect(before['admin org']).toEqual([10, 1]);
  const admin = await crew.as();
  try {
    const response = await admin.post('project-card-move', { card_id: empty, to_list_id: f.teamBoard.done, order: [empty], justification: 'Sem horas a registrar' });
    expect(response.status(), await response.text()).toBe(200);
  } finally { await crew.dispose(); }
  expect(count('tickets WHERE audience=\'project_internal\' AND project_card_id=' + empty)).toBe(1);
  expect(count('ticket_time_entries WHERE project_card_id=' + empty)).toBe(0);
  expect(count('ticket_time_entries WHERE project_id=' + f.teamBoard.id)).toBe(entriesBefore);
  expect(snapshot(f)).toEqual(before);
});

// ---- proof 5: REQ-P1, read-only roles must not modify an internal ticket -----------------------------------

test('@int-5 REQ-P1: viewer, root manager and executive cannot modify a project_internal ticket (ticket-detail POST handlers, cancel-ticket)', async () => {
  const f = track(fixture()), crew = F.actors();
  const mk = () => agent(f, [f.org], { ticket_scope: 'all' });
  const P = { viewer: mk(), rootManager: mk(), executive: mk(), contributor: mk(), teamManager: mk() };
  const target = mk();
  const rootBoard = root(f, ' Root', f.org, { manager: [P.rootManager] });
  const teamBoard = team(f, rootBoard, ' Team', { manager: [P.teamManager], contributor: [P.contributor], viewer: [P.viewer] });
  grant(f.org, P.executive);
  language(Object.values(P));
  const s = await signIn(crew, P);
  const other = Number(scalar("SELECT MAX(id) FROM statuses"));
  const newTicket = label => internalTicket(f, teamBoard, card(f, teamBoard, ' ' + label), null, ' ' + label);
  // Each action is a POST to the ticket detail page; `changed` reads the observable effect (fresh ticket per attempt).
  const state = t => scalar(`SELECT CONCAT_WS('|',status_id,IFNULL(assignee_id,'-'),IFNULL(due_date,'-'),IFNULL(organization_id,'-'),(SELECT COUNT(*) FROM comments WHERE ticket_id=${t}),(SELECT COUNT(*) FROM ticket_time_entries WHERE ticket_id=${t} AND ended_at IS NULL)) FROM tickets WHERE id=${t}`);
  const detail = (a, t, form) => a.r.post('/index.php?page=ticket&id=' + t, { maxRedirects: 0, form: { csrf_token: a.csrf, ...form } });
  const actions = {
    add_comment: (a, t) => detail(a, t, { add_comment: '1', comment: 'REQ-P1 comment' }),
    change_status: (a, t) => detail(a, t, { change_status: '1', status_id: String(other) }),
    assign_agent: (a, t) => detail(a, t, { assign_agent: '1', assignee_id: '' }),
    update_due_date: (a, t) => detail(a, t, { update_due_date: '1', due_date: '2027-03-01' }),
    update_company: (a, t) => detail(a, t, { update_company: '1', organization_id: '' }),
    stop_timer_now: (a, t) => detail(a, t, { stop_timer_now: '1' }),
    'app-add-comment': (a, t) => a.post('app-add-comment', { ticket_id: t, content: 'REQ-P1 app comment' }),
    'agent-add-comment': (a, t) => a.post('agent-add-comment', { ticket_id: t, content: 'REQ-P1 agent comment' }),
    'agent-update-status': (a, t) => a.post('agent-update-status', { ticket_id: t, status_id: other })
  };
  const control = name => name === 'contributor' || name === 'teamManager';
  const outcome = [], writes = [], controlFailures = [];
  try {
    for (const [name, who] of Object.entries(P)) {
      for (const [action, call] of Object.entries(actions)) {
        const t = newTicket(name + action);
        if (action === 'assign_agent') dbQuery(`UPDATE tickets SET assignee_id=${target.id} WHERE id=${t}`);
        // A running timer owned by the actor (the writer gate would refuse to start one for read-only roles).
        if (action === 'stop_timer_now') dbQuery(`INSERT INTO ticket_time_entries (ticket_id,user_id,started_at,duration_minutes,is_manual,audience,project_card_id,project_id,front_id_at_entry,created_at)
          SELECT id,${P[name].id},NOW(),0,0,'project_internal',project_card_id,project_id,front_id_at_entry,NOW() FROM tickets WHERE id=${t}`);
        const before = state(t);
        const response = await call(s[name], t);
        const changed = state(t) !== before;
        outcome.push(`${name} / ${action}: status=${response.status()} location=${response.headers().location || '-'} changed=${changed}`);
        if (changed && !control(name)) writes.push(`${name} / ${action}`);
        if (control(name) && !changed) controlFailures.push(`${name} ${action}`);
      }
      const t = newTicket(name + 'cancel');
      const response = await F.ticketApi(s[name], 'cancel-ticket', { ticket_id: String(t) });
      const exists = count('tickets WHERE id=' + t) === 1;
      outcome.push(`${name} / cancel-ticket: status=${response.status()} deleted=${!exists}`);
      if (!exists && !control(name)) writes.push(`${name} / cancel-ticket`);
      if (control(name) && exists) controlFailures.push(name + ' cancel-ticket');
    }
  } finally { await crew.dispose(); }
  console.log(outcome.join('\n'));
  expect(writes, 'SECURITY: read-only role modified an internal ticket:\n' + writes.join('\n')).toEqual([]);
  expect(controlFailures, 'controls must change the ticket (test sensitivity)').toEqual([]);
});

// ---- M1: card rows reused onto a support ticket stay visible to the board-authorized own-scope agent ---------

test('@int-6 M1: card-origin rows associated to a support ticket stay visible to a ticket_scope=own agent authorized by board and front', async () => {
  const f = track(fixture());
  const worker = agent(f, [f.org], { ticket_scope: 'all' }), own = agent(f, [f.org], { ticket_scope: 'own' });
  const rootBoard = root(f, ' Root', f.org, { contributor: [worker, own] }), teamBoard = team(f, rootBoard, ' Team', { contributor: [worker, own] });
  language([worker, own]);
  const cardId = card(f, teamBoard, ' Reused card');
  write(f, null, cardId, 10, worker);
  expect(minutes(own, 'team', teamBoard.id)).toBe(10);
  // UC-5 reuse: the card links an existing support ticket of the company and its rows are associated to it.
  const support = supportTicket(f, f.org, ' Linked support');
  dbQuery(`INSERT INTO project_card_ticket_links (card_id,ticket_id) VALUES (${cardId},${support});
    UPDATE ticket_time_entries SET ticket_id=${support} WHERE project_card_id=${cardId}`);
  expect(count('ticket_time_entries WHERE project_card_id=' + cardId + ' AND ticket_id=' + support + " AND audience='project_internal'")).toBe(1);
  expect(minutes(own, 'team', teamBoard.id)).toBe(10);
  expect(minutes({ id: f.adminId }, 'team', teamBoard.id)).toBe(10);
});
