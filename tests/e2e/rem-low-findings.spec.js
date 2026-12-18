// R02: behavioral regressions for low findings L2 (filtered reports) and L4 (delete card-only time entry).
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { admin } = require('./env');
const { fixture, dbQuery, phpAs, agent, root, team, card, language, count, sql } = F;

const tracked = [];
const track = f => { tracked.push(f); return f; };
const ids = query => F.lines(dbQuery(query)).filter(Boolean).map(Number);

test.afterAll(() => {
  if (!tracked.length) return;
  const names = tracked.map(f => f.name), list = a => a.length ? a.join(',') : '0';
  const like = (column) => names.map(n => `${column} LIKE ${sql(n + '%')}`).join(' OR ');
  const boards = ids(`SELECT id FROM project_boards WHERE ${like('name')}`);
  const users = ids(`SELECT id FROM users WHERE first_name IN (${names.map(sql).join(',')})`);
  const tickets = ids(`SELECT id FROM tickets WHERE project_id IN (${list(boards)}) OR ${like('title')}`);
  dbQuery(`DELETE FROM project_card_history WHERE card_id IN (SELECT id FROM project_cards WHERE board_id IN (${list(boards)}));
    DELETE FROM ticket_time_entries WHERE project_id IN (${list(boards)}) OR ticket_id IN (${list(tickets)}) OR user_id IN (${list(users)});
    DELETE FROM tickets WHERE id IN (${list(tickets)});
    DELETE FROM project_boards WHERE id IN (${list(boards)}) AND parent_board_id IS NOT NULL;
    DELETE FROM project_boards WHERE id IN (${list(boards)});
    DELETE FROM users WHERE id IN (${list(users)})`);
  F.resetPilotData();
  expect(ids(`SELECT id FROM project_boards WHERE ${like('name')} UNION SELECT id FROM tickets WHERE ${like('title')}`)).toEqual([]);
});

function write(f, ticketId, cardId, minutes, worker, day) {
  const origin = cardId ? "['audience'=>'project_internal','project_card_id'=>" + cardId + ']' : 'null';
  const end = new Date(Date.parse(day + 'T09:00:00Z') + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const out = phpAs(f.adminId, `echo json_encode(time_entry_write(current_user(), ${ticketId || 'null'}, ${worker.id},
    ['started_at'=>'${day} 09:00:00','ended_at'=>'${end}','duration_minutes'=>${minutes}], ${origin}));`);
  expect(out).toBeGreaterThan(0);
  return out;
}

test('@r02-l2 tag-filtered report: chunked ticket id list keeps ticket rows, excludes card-only rows, unfiltered keeps both', async () => {
  const f = track(fixture());
  const worker = agent(f, [f.org], { ticket_scope: 'all' });
  const rb = root(f, ' Root', f.org, { manager: [worker] });
  const c = card(f, rb, ' Card');
  const tag = 'r02t' + f.name.replace(/\W/g, '').slice(-8).toLowerCase();
  const tickets = [0, 1, 2].map(i => F.supportTicket(f, f.org, ' Tagged ' + i));
  dbQuery(`UPDATE tickets SET tags=${sql(tag)} WHERE id IN (${tickets.join(',')})`);
  tickets.forEach((t, i) => write(f, t, null, 10 * (i + 1), worker, '2026-11-1' + i));
  write(f, null, c, 40, worker, '2026-11-15');
  const run = (chunk, tags) => phpAs(f.adminId, `require_once BASE_PATH.'/includes/modules/reports/report-query.php';
    $u = current_user(); $r = report_query_time_entries(['tab'=>'summary','range_start'=>'2026-11-01 00:00:00','range_end'=>'2026-11-30 23:59:59',
      'selected_agents'=>[${worker.id}],'selected_tags'=>${JSON.stringify(tags)}], $u, true, 0, [], ${chunk});
    echo json_encode(['minutes'=>$r['totals']['minutes']]);`).minutes;
  expect(run(1, [tag])).toBe(60);       // one id per chunk, merged: all ticket rows, no card-only row
  expect(run(5000, [tag])).toBe(60);
  expect(run(5000, [])).toBe(100);      // no ticket filter: card-only work included
});

test('@r02-l4 delete card-only time entry: author and admin may, other agent and read-only member may not', async () => {
  const f = track(fixture()), crew = F.actors();
  const mk = () => agent(f, [f.org], { ticket_scope: 'all' });
  const author = mk(), other = mk(), viewer = mk();
  const rb = root(f, ' Root', f.org, { manager: [mk()] });
  const tb = team(f, rb, ' Team', { contributor: [author, other], viewer: [viewer] });
  const c = card(f, tb, ' Card');
  language([author, other, viewer]);
  const sess = { author: await crew.as(author), other: await crew.as(other), viewer: await crew.as(viewer), admin: await crew.as(admin) };
  try {
    const del = (who, id) => F.ticketApi(sess[who], 'delete-time-entry', { entry_id: String(id) });
    const e1 = write(f, null, c, 15, author, '2026-11-10');
    expect((await del('other', e1)).status()).toBe(403);
    expect((await del('viewer', e1)).status()).toBe(403);
    expect(count('ticket_time_entries WHERE id=' + e1)).toBe(1);
    const ok = await del('author', e1);
    expect(ok.status(), await ok.text()).toBe(200);
    expect(count('ticket_time_entries WHERE id=' + e1)).toBe(0);
    expect(count(`project_card_history WHERE kind='time_deleted' AND entry_id=${e1}`)).toBe(1);
    const e2 = write(f, null, c, 5, author, '2026-11-11');
    expect((await del('admin', e2)).status()).toBe(200);
  } finally { await crew.dispose(); }
});
