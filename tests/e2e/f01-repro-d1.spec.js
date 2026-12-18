// F01-T01: D1 reproduction. Every completion-state change of an enabled board passes the completion invariants.
const { test, expect } = require('@playwright/test');
const { dbQuery } = require('./helpers');
const { fixture, session, enabled, activation, scalar, count } = require('./project-workspace-fixtures');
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
const history = (card, kind) => count('project_card_history WHERE card_id=' + card + " AND kind='" + kind + "'");
const isDone = list => scalar('SELECT is_done FROM project_lists WHERE id=' + list);

test('@f01-d1-control moving into the final column without hours or reason is refused', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  const card = f.card('Controle');
  const r = await admin.post('project-card-move', { card_id: card, to_list_id: f.a.done, order: [] });
  expect(r.status(), await r.text()).toBe(409);
  expect((await r.json()).completion_required).toBe(true);
  expect(scalar('SELECT list_id FROM project_cards WHERE id=' + card)).toBe(String(f.a.open));
  expect(history(card, 'completed')).toBe(0);
});

test('@f01-d1-e3 creating a card directly in the final column of an enabled board is refused', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  const title = f.name + 'Direct';
  const r = await admin.post('project-card-save', { board_id: f.a.id, list_id: f.a.done, title });
  expect(r.status(), await r.text()).toBe(409);
  expect(count('project_cards WHERE board_id=' + f.a.id + " AND title='" + title + "'")).toBe(0);
  // A non-final column still accepts new cards.
  const open = await admin.post('project-card-save', { board_id: f.a.id, list_id: f.a.open, title: title + 'Open' });
  expect(open.status(), await open.text()).toBe(200);
});

test('@f01-d1-e3-legacy a legacy board still creates cards in any column', async () => {
  const f = fixture(), admin = await as();
  const title = f.name + 'Legacy';
  dbQuery('UPDATE project_lists SET is_done=1 WHERE id=' + f.a.done);
  const r = await admin.post('project-card-save', { board_id: f.a.id, list_id: f.a.done, title });
  expect(r.status(), await r.text()).toBe(200);
  expect(count('project_cards WHERE list_id=' + f.a.done + " AND title='" + title + "'")).toBe(1);
});

test('@f01-d1-e4 switching the final column while it or the new one holds cards is refused', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  f.card('Aberto');
  const r = await admin.form(f.a.id, 'final-list', { final_list_id: String(f.a.open) });
  expect(r.status()).toBe(409);
  expect(isDone(f.a.open)).toBe('0');
  expect(isDone(f.a.done)).toBe('1');
  // Choosing the current final column again changes nothing.
  expect((await admin.form(f.a.id, 'final-list', { final_list_id: String(f.a.done) })).status()).toBe(303);
  expect(isDone(f.a.done)).toBe('1');
});

test('@f01-d1-e5 activation records the completion of cards already in the final column', async () => {
  const f = fixture(), admin = await as();
  const done = f.card('Pronto'), open = f.card('Aberto');
  dbQuery('UPDATE project_cards SET list_id=' + f.a.done + ' WHERE id=' + done);
  await enabled(f, admin);
  expect(history(done, 'completed')).toBe(1);
  expect(history(open, 'completed')).toBe(0);
  expect(count('tickets WHERE project_card_id=' + done)).toBe(0);
});

test('@f01-d1-e5-idempotent pause and reactivation add no duplicate completion', async () => {
  const f = fixture(), admin = await as();
  const done = f.card('Pronto');
  dbQuery('UPDATE project_cards SET list_id=' + f.a.done + ' WHERE id=' + done);
  await enabled(f, admin);
  for (let i = 0; i < 2; i++) {
    expect((await admin.form(f.a.id, 'pause', {})).status()).toBe(303);
    expect((await admin.form(f.a.id, 'activate', activation(f))).status()).toBe(303);
  }
  expect(history(done, 'completed')).toBe(1);
  expect(history(done, 'reopened')).toBe(0);
});
