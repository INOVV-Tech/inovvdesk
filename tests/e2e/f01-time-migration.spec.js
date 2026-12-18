// F01-T03: time ledger migration on fresh and legacy schemas (expand-only, idempotent, rollback guarded).
const { test, expect } = require('@playwright/test');
const { dbQuery, php } = require('./helpers');
const { fixture, session, enabled, insert, scalar, count, sql } = require('./project-workspace-fixtures');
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

const where = "TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries'";
const named = name => "information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries' AND CONSTRAINT_NAME=" + sql(name);
const shape = () => ({
  nullable: scalar('SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE ' + where + " AND COLUMN_NAME='ticket_id'"),
  check: count(named('chk_tte_origin')),
  fk: count("information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries' AND CONSTRAINT_NAME='fk_tte_project_card' AND DELETE_RULE='RESTRICT'"),
  index: scalar("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE " + where + " AND INDEX_NAME='idx_time_project_started'")
});
const migrated = { nullable: 'YES', check: 1, fk: 1, index: 'project_id,started_at' };
const violations = () => {
  const v = JSON.parse(php(boot + 'echo json_encode(time_entry_origin_violations());'));
  return { V1: v.V1, V2: v.V2, V3: v.V3, V4: v.V4, V5: v.V5 };
};
const clean = { V1: 0, V2: 0, V3: 0, V4: 0, V5: 0 };
const rows = ids => dbQuery('SELECT * FROM ticket_time_entries WHERE id IN (' + ids.join(',') + ') ORDER BY id');
const ticketFk = () => scalar("SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE " + where
  + " AND COLUMN_NAME='ticket_id' AND REFERENCED_TABLE_NAME='tickets'");

// Card-only rows written by other specs cannot exist in the legacy layout: park them while the layout is legacy.
function park() {
  dbQuery('DROP TABLE IF EXISTS f01_parked; CREATE TABLE f01_parked AS SELECT * FROM ticket_time_entries WHERE ticket_id IS NULL;'
    + ' DELETE FROM ticket_time_entries WHERE ticket_id IS NULL');
}
function unpark() {
  dbQuery('INSERT INTO ticket_time_entries SELECT * FROM f01_parked; DROP TABLE f01_parked');
}
// Recreate the pre-F01 layout of ticket_time_entries in this disposable installation.
function legacy() {
  const s = shape(), drops = [];
  if (s.fk) drops.push('DROP FOREIGN KEY fk_tte_project_card');
  if (s.check) drops.push('DROP CONSTRAINT chk_tte_origin');
  if (s.index !== 'NULL') drops.push('DROP INDEX idx_time_project_started');
  if (drops.length) dbQuery('ALTER TABLE ticket_time_entries ' + drops.join(', '));
  dbQuery('ALTER TABLE ticket_time_entries MODIFY ticket_id INT NOT NULL');
  expect(shape()).toEqual({ nullable: 'NO', check: 0, fk: 0, index: 'NULL' });
}
async function upgrade(admin) {
  const response = await admin.r.get('/upgrade.php');
  expect(response.status()).toBe(200);
  return response.text();
}
function ticket(f, audience, card = null, board = f.a) {
  const origin = audience === 'project_internal' ? [card, board.id, 'NULL'] : ['NULL', 'NULL', 'NULL'];
  return insert('INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id,audience,project_card_id,project_id,front_id_at_entry) VALUES ('
    + ["LEFT(REPLACE(UUID(),'-',''),16)", sql(f.name + audience), f.agent.id, f.agent.id, f.org, '(SELECT MIN(id) FROM statuses)', sql(audience), ...origin].join(',') + ')');
}
function entry(f, ticketId, audience = 'support', card = null, board = f.a, minutes = 30) {
  const origin = audience === 'project_internal' ? [card, board.id] : ['NULL', 'NULL'];
  return insert('INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,ended_at,duration_minutes,is_manual,audience,project_card_id,project_id) VALUES ('
    + [ticketId === null ? 'NULL' : ticketId, f.agent.id, "'2026-11-24 09:00:00'", "'2026-11-24 09:30:00'", minutes, 1, sql(audience), ...origin].join(',') + ')');
}
const link = (card, ticketId) => dbQuery('INSERT INTO project_card_ticket_links(card_id,ticket_id) VALUES (' + card + ',' + ticketId + ')');

test('@f01-mig-fresh fresh install ships the nullable ledger with its constraints', async () => {
  expect(shape()).toEqual(migrated);
  expect(violations()).toEqual(clean);
  const f = fixture(), support = ticket(f, 'support');
  // MariaDB enforces chk_tte_origin: a project row without its card is rejected and nothing is written.
  const before = count('ticket_time_entries');
  expect(() => dbQuery('INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,audience) VALUES ('
    + support + ',' + f.agent.id + ",NOW(),'project_internal')")).toThrow(/chk_tte_origin|4025|CONSTRAINT/i);
  expect(() => dbQuery('INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,audience) VALUES (NULL,'
    + f.agent.id + ",NOW(),'support')")).toThrow(/chk_tte_origin|4025|CONSTRAINT/i);
  expect(count('ticket_time_entries')).toBe(before);
});

test('@f01-mig-legacy upgrade twice converges, leaves legacy rows byte-identical and violations at zero', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  park();
  try {
    legacy();
    const card = f.card('Origem'), shared = f.card('Compartilhado'), old = f.card('Legado', f.b);
    const internal = ticket(f, 'project_internal', card), support = ticket(f, 'support'), legacySupport = ticket(f, 'support');
    link(card, internal); link(shared, support); link(old, legacySupport);
    const ids = [
      entry(f, support),                                       // plain support row
      entry(f, internal, 'project_internal', card),            // card origin on the internal ticket
      entry(f, support, 'project_internal', shared),           // card origin on a linked support ticket
      entry(f, internal),                                      // D2-shaped: support audience on an internal ticket
      entry(f, legacySupport)                                  // support row linked to a card of a legacy board
    ];
    const before = rows(ids);
    const states = [];
    for (let i = 0; i < 2; i++) {
      const page = await upgrade(admin);
      expect(page).not.toContain('ERROR: Project workspace migration');
      states.push(dbQuery('SHOW CREATE TABLE ticket_time_entries'));
      expect(shape()).toEqual(migrated);
      expect(rows(ids)).toBe(before);
    }
    expect(states[1]).toBe(states[0]);
    expect(violations()).toEqual(clean);
    expect(Number(JSON.parse(php(boot + 'echo json_encode(time_entry_origin_violations());')).legacy_d2)).toBeGreaterThan(0);
    expect(scalar("SELECT audience FROM ticket_time_entries WHERE id=" + ids[3])).toBe('support');
  } finally {
    await upgrade(admin);
    unpark();
  }
});

test('@f01-mig-dangling a dangling card reference keeps the FK out with a warning until it is cleaned', async () => {
  const f = fixture(), admin = await as();
  park();
  try {
    legacy();
    const support = ticket(f, 'support');
    const dangling = entry(f, support, 'project_internal', 2147480000);
    const page = await upgrade(admin);
    expect(page).toContain('WARN: Time card foreign key not added: 1 time entries reference missing project cards.');
    expect(shape()).toEqual({ ...migrated, fk: 0 });
    expect(count('ticket_time_entries WHERE id=' + dangling)).toBe(1);
    dbQuery('DELETE FROM ticket_time_entries WHERE id=' + dangling);
    expect(await upgrade(admin)).not.toContain('WARN: Time card foreign key');
    expect(shape()).toEqual(migrated);
  } finally {
    await upgrade(admin);
    unpark();
  }
});

test('@f01-mig-lazy the first card move migrates a legacy schema lazily', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  const card = f.card('Mover');
  park();
  try {
    legacy();
    const r = await admin.post('project-card-move', { card_id: card, to_list_id: f.a.open, order: [card] });
    expect(r.status(), await r.text()).toBe(200);
    expect(shape()).toEqual(migrated);
  } finally {
    await upgrade(admin);
    unpark();
  }
});

test('@f01-mig-rollback schema rollback aborts while card-only rows exist and succeeds without them', async () => {
  const f = fixture(), admin = await as();
  await enabled(f, admin);
  const card = f.card('Sem ticket');
  park();
  try {
    // Documented procedure (docs/PROJECTS_MODULE.md): refuse while card-only rows exist.
    const rollback = () => {
      if (count('ticket_time_entries WHERE ticket_id IS NULL') > 0) return false;
      const fk = ticketFk();
      dbQuery('ALTER TABLE ticket_time_entries DROP FOREIGN KEY fk_tte_project_card, DROP CONSTRAINT chk_tte_origin, DROP FOREIGN KEY ' + fk);
      dbQuery('ALTER TABLE ticket_time_entries MODIFY ticket_id INT NOT NULL');
      dbQuery('ALTER TABLE ticket_time_entries ADD CONSTRAINT ' + fk + ' FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE');
      return true;
    };
    const cardOnly = entry(f, null, 'project_internal', card);
    const before = rows([cardOnly]);
    expect(rollback()).toBe(false);
    // The engine refuses the narrowing as well; nothing changes.
    expect(() => dbQuery('ALTER TABLE ticket_time_entries MODIFY ticket_id INT NOT NULL')).toThrow();
    expect(rows([cardOnly])).toBe(before);
    expect(shape()).toEqual(migrated);
    dbQuery('DELETE FROM ticket_time_entries WHERE id=' + cardOnly);
    expect(rollback()).toBe(true);
    expect(shape().nullable).toBe('NO');
    expect(scalar("SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='ticket_time_entries' AND REFERENCED_TABLE_NAME='tickets'")).toBe('CASCADE');
    await upgrade(admin);
    expect(shape()).toEqual(migrated);
  } finally {
    await upgrade(admin);
    unpark();
  }
});
