const { expect, request } = require('@playwright/test');
const { admin, baseURL } = require('./env');
const { dbQuery, php } = require('./helpers');
const { randomUUID } = require('crypto');

const api = action => '/index.php?page=api&action=' + action;
const boardUrl = (id, tab = 'general') => '/index.php?page=project&board_id=' + id + '&tab=' + tab;
const sql = value => "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
const lines = output => output.trim().split(/\r?\n/).slice(1);
const scalar = query => lines(dbQuery(query))[0];
const count = query => Number(scalar('SELECT COUNT(*) FROM ' + query));
const insert = query => Number(scalar(query + '; SELECT LAST_INSERT_ID()'));
const password = 'Workspace123!test';
let hash;

function fixture(options = {}) {
  const name = 'PW' + randomUUID().slice(0, 8);
  const adminId = Number(scalar('SELECT id FROM users WHERE email=' + sql(admin.email)));
  const org = insert('INSERT INTO organizations (name) VALUES (' + sql(name) + ')');
  function user(kind = 'agent', companyAccess = false) {
    hash ||= php('echo password_hash(' + JSON.stringify(password) + ', PASSWORD_DEFAULT);').trim();
    const email = randomUUID() + '@workspace.test';
    const perms = JSON.stringify({ can_view_all_company_projects: companyAccess, organization_ids: [org] });
    const id = insert(`INSERT INTO users (email,password,first_name,role,permissions,organization_id)
      VALUES (${sql(email)},${sql(hash)},${sql(name)},${sql(kind)},${sql(perms)},${org})`);
    return { id, email, password };
  }
  const manager = user(), agent = user('agent', true), viewer = user(), client = user('user');
  function board(label, company = org) {
    const id = insert(`INSERT INTO project_boards (name,created_by,organization_id) VALUES (${sql(name+label)},${adminId},${company || 'NULL'})`);
    const open = insert(`INSERT INTO project_lists (board_id,name) VALUES (${id},'Aberta')`);
    const done = insert(`INSERT INTO project_lists (board_id,name) VALUES (${id},'Concluído')`);
    return { id, open, done };
  }
  const a = board('A', options.noCompany ? 0 : org), b = board('B', 0);
  function card(title, target = a, assignee = null) {
    return insert(`INSERT INTO project_cards (board_id,list_id,title,created_by,assignee_id) VALUES
      (${target.id},${target.open},${sql(title)},${adminId},${assignee || 'NULL'})`);
  }
  return { name, adminId, org, manager, agent, viewer, client, user, board, a, b, card };
}

// Each actor owns a distinct cookie jar, reused across revocation and board changes.
async function session(actor = admin) {
  const r = await request.newContext({ baseURL });
  const html = await (await r.get('/index.php?page=login')).text();
  const token = html.match(/name="csrf_token" value="([^"]+)"/)[1];
  const result = await r.post('/index.php?page=login', {
    form: { email: actor.email, password: actor.password, csrf_token: token }, maxRedirects: 0
  });
  expect(result.status()).toBe(302);
  const home = await (await r.get('/index.php?page=work')).text();
  const csrf = home.match(/name="csrf-token" content="([^"]+)"/)[1];
  return { r, csrf,
    form: (id, action, fields = {}, upload = false) => r.post(boardUrl(id), {
      [upload ? 'multipart' : 'form']: { csrf_token: csrf, project_action: action, ...fields }, maxRedirects: 0
    }),
    post: (action, data) => r.post(api(action), { data, headers: { 'X-CSRF-Token': csrf } }),
    detail: id => r.get(api('project-card-detail') + '&id=' + id),
    upload: (id, bytes) => r.post(api('upload'), { multipart: {
      csrf_token: csrf, card_id: String(id), file: { name: 'work.txt', mimeType: 'text/plain', buffer: Buffer.from(bytes) }
    } })
  };
}

function activation(f, board = f.a) {
  return { organization_id: board.id === f.a.id ? scalar('SELECT IFNULL(organization_id,0) FROM project_boards WHERE id='+board.id) : '0',
    manager_id: String(f.manager.id), final_list_id: String(board.done), members_reviewed: '1',
    ['roles['+f.viewer.id+']']: 'viewer', ['roles['+f.agent.id+']']: 'contributor' };
}
async function enabled(f, s, board = f.a) {
  const response = await s.form(board.id, 'activate', activation(f, board));
  expect(response.status(), await response.text()).toBe(303);
}
async function front(f, s, visibility = 'restricted', board = f.a) {
  const name = f.name + visibility + board.id;
  expect((await s.form(board.id, 'front', { name, visibility })).status()).toBe(303);
  return Number(scalar('SELECT id FROM project_fronts WHERE board_id='+board.id+' AND name='+sql(name)));
}
async function delivery(f, s, board = f.a) {
  expect((await s.form(board.id, 'delivery', { name: f.name, due_date: '2027-01-03', owner_id: String(f.manager.id) })).status()).toBe(303);
  return Number(scalar('SELECT id FROM project_deliveries WHERE board_id='+board.id+' AND name='+sql(f.name)));
}
async function access(s, board, frontId, user, granted) {
  expect((await s.form(board.id, 'front-member', { front_id: String(frontId), user_id: String(user.id), grant: granted ? '1' : '0' })).status()).toBe(303);
}
async function associate(s, board, card, frontId = 0, deliveryId = 0) {
  return s.form(board.id, 'card-scope', { card_id: String(card), front_id: String(frontId), delivery_id: String(deliveryId) });
}

module.exports = { api, boardUrl, sql, scalar, count, insert, lines, fixture, session, activation, enabled, front, delivery, access, associate };
