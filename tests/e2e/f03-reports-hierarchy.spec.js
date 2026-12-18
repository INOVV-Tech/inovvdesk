// F03-T13: internal time reports on the canonical reader, with a project/team filter. ticket_scope comes from the reader.
const { test, expect } = require('@playwright/test');
const F = require('./f03-fixtures');
const { fixture, dbQuery, phpAs, organization, agent, root, team, card, restrictedFront, internalTicket, supportTicket, language } = F;

test.afterAll(() => require('./f03-fixtures').resetPilotData());

const DAY = '2031-03-07';
const b64 = value => "json_decode(base64_decode('" + Buffer.from(JSON.stringify(value)).toString('base64') + "'),true)";

function write(f, ticketId, cardId, minutes, worker) {
  const origin = cardId ? "['audience'=>'project_internal','project_card_id'=>" + cardId + ']' : 'null';
  const end = new Date(Date.parse(DAY + 'T09:00:00Z') + minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const out = phpAs(f.adminId, `echo json_encode(time_entry_write(current_user(), ${ticketId || 'null'}, ${worker.id},
    ['started_at'=>'${DAY} 09:00:00','ended_at'=>'${end}','duration_minutes'=>${minutes}], ${origin}));`);
  expect(out).toBeGreaterThan(0);
  return out;
}

// Report read model for a user and request (the reports page passes $_GET the same way).
function report(user, request) {
  const query = { tab: 'time', time_range: 'custom', from_date: DAY, to_date: DAY, ...request };
  return phpAs(user.id, `$u = current_user(); $state = report_filter_state_from_request(${b64(query)}, $u['role'] === 'admin');
    $r = report_query_time_entries($state, $u, false, 1); echo json_encode(['minutes'=>$r['totals']['minutes'],
    'ids'=>array_map('intval', array_column($r['entries'], 'id')), 'orgs'=>array_map(fn($o)=>[$o['id'], $o['minutes']], array_values($r['by_org']))]);`);
}

function world() {
  const f = fixture();
  f.o2 = organization(f.name + ' O2');
  f.worker = agent(f, [f.org, f.o2], { ticket_scope: 'all' });
  f.all = agent(f, [f.org], { ticket_scope: 'all' });
  f.orgScope = agent(f, [f.org], { ticket_scope: 'organization' });
  f.own = agent(f, [f.org], { ticket_scope: 'own' });
  f.lead = agent(f, [f.org], { ticket_scope: 'own' });
  f.rootA = root(f, ' RootA', f.org, { manager: [f.lead], contributor: [f.worker] });
  f.teamA = team(f, f.rootA, ' TeamA', { contributor: [f.worker] });
  f.rootB = root(f, ' RootB', f.o2, { contributor: [f.worker] });
  f.secret = restrictedFront(f.teamA, f.name + ' Secret', [f.worker]);
  const teamCard = card(f, f.teamA, ' Team card'), secretCard = card(f, f.teamA, ' Secret card', f.secret), otherCard = card(f, f.rootB, ' Other card');
  const s1 = supportTicket(f, f.org, ' Support O1'), linked = supportTicket(f, f.org, ' Linked O1'), s2 = supportTicket(f, f.o2, ' Support O2');
  dbQuery(`INSERT INTO project_card_ticket_links (card_id,ticket_id) VALUES (${teamCard},${linked})`);
  f.support = [write(f, s1, null, 160, f.worker), write(f, linked, null, 320, f.worker), write(f, s2, null, 1280, f.worker),
    write(f, s1, null, 4, f.own), write(f, s2, null, 2, f.orgScope)];
  f.cardOnly = write(f, null, teamCard, 40, f.worker);
  f.secretOnly = write(f, null, secretCard, 80, f.worker);
  f.internal = write(f, internalTicket(f, f.teamA, teamCard), null, 20, f.worker);
  f.other = write(f, null, otherCard, 640, f.worker);
  language([f.worker, f.all, f.orgScope, f.own, f.lead]);
  return f;
}

test('@f03-t13 reports: ticket_scope through the reader, unticketed rows for authorized readers, project filter', async ({ page }) => {
  const f = world(), admin = { id: f.adminId }, orgs = { organizations: [f.org, f.o2] };
  // Support-only rows per ticket_scope (same rows as before F03): admin/all everything, organization by ticket company, own by author.
  const supportOnly = (user, expected) => {
    const r = report(user, orgs);
    expect(r.ids.filter(id => f.support.includes(id)).sort((a, b) => a - b)).toEqual(expected.sort((a, b) => a - b));
  };
  supportOnly(admin, f.support);
  supportOnly(f.all, f.support);
  supportOnly(f.orgScope, [f.support[0], f.support[1], f.support[3]]);
  supportOnly(f.own, [f.support[3]]);
  // Totals: support 1766; project rows only where the board (and front) is visible.
  expect(report(admin, orgs).minutes).toBe(1766 + 40 + 80 + 20 + 640);
  expect(report(f.all, orgs).minutes).toBe(1766);
  expect(report(f.orgScope, orgs).minutes).toBe(484);
  expect(report(f.own, orgs).minutes).toBe(4);
  const lead = report(f.lead, orgs);
  expect(lead.ids.sort((a, b) => a - b)).toEqual([f.cardOnly, f.internal].sort((a, b) => a - b));
  // Company grouping uses the entry's effective company (board for project work).
  expect(report(admin, orgs).orgs.sort()).toEqual([[f.org, 160 + 320 + 4 + 40 + 80 + 20], [f.o2, 1280 + 2 + 640]].sort());
  // Project filter: a root expands to its teams; a team is itself; invisible boards give nothing.
  expect(report(admin, { ...orgs, project_id: String(f.rootA.id) }).minutes).toBe(140);
  expect(report(admin, { ...orgs, project_id: String(f.teamA.id) }).minutes).toBe(140);
  expect(report(admin, { ...orgs, project_id: String(f.rootB.id) }).minutes).toBe(640);
  expect(report(f.lead, { ...orgs, project_id: String(f.rootA.id) }).minutes).toBe(60);
  expect(report(f.lead, { ...orgs, project_id: String(f.rootB.id) }).minutes).toBe(0);
  // The reports page offers the filter with the boards the reader can see.
  const s = await F.session();
  const html = await (await s.r.get('/index.php?page=admin&section=reports&tab=time&project_id=' + f.rootA.id)).text();
  expect(html).toContain('name="project_id"');
  expect(html).toMatch(new RegExp('<option value="' + f.rootA.id + '"[^>]*selected'));
  await s.r.dispose();
});
