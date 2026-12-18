// Shared F03 fixtures. Builds on project-workspace-fixtures (imported, never modified).
const { expect } = require('@playwright/test');
const { dbQuery, php } = require('./helpers');
const pw = require('./project-workspace-fixtures');
const { sql, scalar, count, insert, session, api, boardUrl } = pw;

const boot = "define('BASE_PATH','/var/www/html'); require BASE_PATH.'/config.php'; require BASE_PATH.'/includes/database.php'; require BASE_PATH.'/includes/functions.php'; require BASE_PATH.'/includes/auth.php';";

// Runs PHP as the given user id (0 = no session) and decodes the echoed JSON.
function phpAs(userId, code) {
  return JSON.parse(php(boot + (userId ? '$_SESSION["user_id"]=' + Number(userId) + ';' : '') + code));
}

// New F03 specs pin the app language and each actor's language.
function language(users, lang = 'pt') {
  dbQuery("UPDATE settings SET setting_value='pt' WHERE setting_key='app_language'");
  const ids = users.map(u => Number(u.id || u)).filter(Boolean);
  if (ids.length) dbQuery('UPDATE users SET language=' + sql(lang) + ' WHERE id IN (' + ids.join(',') + ')');
}

// One cookie jar per actor; dispose() closes every jar opened through as().
function actors() {
  const list = [];
  return {
    as: async person => { const s = await session(person); list.push(s); return s; },
    dispose: () => Promise.all(list.splice(0).map(s => s.r.dispose()))
  };
}

function lists(boardId) {
  const open = insert(`INSERT INTO project_lists (board_id,name,sort_order) VALUES (${boardId},'Aberta',0)`);
  const done = insert(`INSERT INTO project_lists (board_id,name,sort_order,is_done) VALUES (${boardId},'Concluído',1,1)`);
  return { id: boardId, open, done };
}

function member(boardId, user, role) {
  dbQuery(`INSERT INTO project_board_members (board_id,user_id,project_role) VALUES (${boardId},${user.id},${sql(role)})
    ON DUPLICATE KEY UPDATE project_role=VALUES(project_role)`);
}

// Workspace-enabled root board with explicit roles: { manager: [users], contributor: [...], viewer: [...] }.
function root(f, label, organizationId, roles = {}) {
  const lead = (roles.manager || [])[0];
  const id = insert(`INSERT INTO project_boards (name,created_by,organization_id,workspace_enabled,manager_id)
    VALUES (${sql(f.name + label)},${f.adminId},${organizationId || 'NULL'},1,${lead ? lead.id : 'NULL'})`);
  for (const [role, users] of Object.entries(roles)) for (const u of users) member(id, u, role);
  return lists(id);
}

// Team (child board) inheriting the root organization, as project_workspace_create_child does.
function team(f, parent, label, roles = {}) {
  const lead = (roles.manager || [])[0];
  const id = insert(`INSERT INTO project_boards (name,parent_board_id,organization_id,created_by,workspace_enabled,manager_id)
    SELECT ${sql(f.name + label)},id,organization_id,${f.adminId},1,${lead ? lead.id : 'NULL'} FROM project_boards WHERE id=${parent.id}`);
  for (const [role, users] of Object.entries(roles)) for (const u of users) member(id, u, role);
  return lists(id);
}

function card(f, board, title, frontId = null) {
  return insert(`INSERT INTO project_cards (board_id,list_id,title,created_by,front_id)
    VALUES (${board.id},${board.open},${sql(f.name + title)},${f.adminId},${frontId || 'NULL'})`);
}

function restrictedFront(board, name, users = []) {
  const id = insert(`INSERT INTO project_fronts (board_id,name,visibility) VALUES (${board.id},${sql(name)},'restricted')`);
  for (const u of users) dbQuery(`INSERT INTO project_front_members (front_id,user_id) VALUES (${id},${u.id})`);
  return id;
}

// project_internal ticket bound to a card, as the card ticket path writes it.
function internalTicket(f, board, cardId, frontId = null, title = 'Internal') {
  return insert(`INSERT INTO tickets (hash,title,user_id,organization_id,status_id,audience,project_card_id,project_id,front_id_at_entry)
    VALUES (LEFT(REPLACE(UUID(),'-',''),16),${sql(f.name + title)},${f.adminId},
    (SELECT organization_id FROM project_boards WHERE id=${board.id}),(SELECT MIN(id) FROM statuses),'project_internal',${cardId},${board.id},${frontId || 'NULL'})`);
}

function supportTicket(f, organizationId, title = 'Support') {
  return insert(`INSERT INTO tickets (hash,title,user_id,organization_id,status_id)
    VALUES (LEFT(REPLACE(UUID(),'-',''),16),${sql(f.name + title)},${f.adminId},${organizationId || 'NULL'},(SELECT MIN(id) FROM statuses))`);
}

function organization(label) {
  return insert('INSERT INTO organizations (name) VALUES (' + sql(label) + ')');
}

// Agent with explicit org memberships and optional extra permission keys.
function agent(f, organizationIds, extra = {}, role = 'agent') {
  const u = f.user(role);
  const perms = JSON.stringify({ can_view_all_company_projects: false, organization_ids: organizationIds, ...extra });
  dbQuery(`UPDATE users SET permissions=${sql(perms)},organization_id=${organizationIds[0] || 'NULL'} WHERE id=${u.id}`);
  return u;
}

// Form-encoded ticket API call (quick-* endpoints read $_POST).
function ticketApi(s, action, fields) {
  return s.r.post(api(action), { form: { csrf_token: s.csrf, ...fields }, headers: { 'X-CSRF-Token': s.csrf } });
}

async function status(s, url) {
  return (await s.r.get(url, { maxRedirects: 0 })).status();
}

function divergentChildren(rootIds) {
  return count(`project_boards c JOIN project_boards r ON r.id=c.parent_board_id
    WHERE r.id IN (${rootIds.join(',')}) AND NOT (c.organization_id <=> r.organization_id)`);
}

// project-workspace-access @pw001 needs an installation without pilot data and runs after the f03-* specs
// (alphabetical order in the shared e2e database). Every F03 spec calls this in test.afterAll.
function resetPilotData() {
  dbQuery(`DELETE FROM project_blockers; DELETE FROM project_documents; DELETE FROM project_front_members;
    UPDATE project_cards SET front_id=NULL, delivery_id=NULL WHERE front_id IS NOT NULL OR delivery_id IS NOT NULL;
    DELETE FROM project_fronts; DELETE FROM project_deliveries; UPDATE project_boards SET workspace_enabled=0 WHERE workspace_enabled=1`);
}

module.exports = { ...pw, expect, resetPilotData, boot, phpAs, language, actors, lists, member, root, team, card, restrictedFront,
  internalTicket, supportTicket, organization, agent, ticketApi, status, divergentChildren, dbQuery, php };
