const { test, expect } = require('@playwright/test');
const { dbQuery } = require('./helpers');
const { api, boardUrl, sql, scalar, count, insert, fixture, session, enabled, associate } = require('./project-workspace-fixtures');

const sessions = [];
async function as(person) {
  const actor = await session(person);
  sessions.push(actor);
  return actor;
}
test.afterEach(async () => { for (const actor of sessions.splice(0)) await actor.r.dispose(); });

async function visit(page, actor, path) {
  await page.context().addCookies((await actor.r.storageState()).cookies);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
}
async function pilot() {
  const f = fixture();
  const admin = await as();
  await enabled(f, admin);
  return { f, admin };
}
const ok = async response => expect(response.status(), await response.text()).toBe(303);
const work = '/index.php?page=work';
const portfolio = '/index.php?page=projects';
const next = page => page.locator('[data-project-next-delivery]');
const day = delta => scalar('SELECT DATE_ADD(CURDATE(), INTERVAL ' + delta + ' DAY)');
async function addDelivery(f, actor, name, date) {
  await ok(await actor.form(f.a.id, 'delivery', { name, due_date: date, owner_id: String(f.manager.id) }));
  return Number(scalar('SELECT id FROM project_deliveries WHERE board_id=' + f.a.id + ' AND name=' + sql(name)));
}
async function addFront(f, actor, name, visibility = 'shared') {
  await ok(await actor.form(f.a.id, 'front', { name, visibility }));
  return Number(scalar('SELECT id FROM project_fronts WHERE board_id=' + f.a.id + ' AND name=' + sql(name)));
}
async function block(actor, board, id, reason, nextActor) {
  await ok(await actor.form(board.id, 'block', { card_id: String(id), reason, next_actor: nextActor }));
}

test('@pw010-carteira projetos ativos agrupados e ordenados no escopo', async ({ page }) => {
  const { f, admin } = await pilot();
  const z = f.board('Zeta'), alfa = f.board('Alfa'), archived = f.board('Arquivado');
  const outside = insert("INSERT INTO organizations (name) VALUES ('Fora')");
  const hidden = f.board('Oculto', outside);
  dbQuery('UPDATE project_boards SET is_archived=1 WHERE id=' + archived.id);
  await enabled(f, admin, f.b);
  await visit(page, await as(f.agent), portfolio);
  const company = page.locator('[data-project-company]').filter({ has: page.getByRole('heading', { name: f.name, exact: true }) });
  await expect(company.locator('article')).toHaveCount(3);
  expect(await company.locator('article').evaluateAll(cards => cards.map(c => Number(c.dataset.projectBoardId)))).toEqual([f.a.id, alfa.id, z.id]);
  const group = page.locator('[data-project-company]').filter({ has: page.getByRole('heading', { name: /Sem empresa|Without a company/i }) });
  await expect(group.locator('article[data-project-board-id="' + f.b.id + '"]')).toBeVisible();
  for (const board of [archived, hidden]) await expect(page.locator('article[data-project-board-id="' + board.id + '"]')).toHaveCount(0);
});

test('@pw011-proxima carteira e geral mostram a mesma entrega e espera autorizada', async ({ page }) => {
  const { f, admin } = await pilot();
  dbQuery("UPDATE users SET first_name='Líder da integração' WHERE id=" + f.manager.id);
  const yesterday = day(-1);
  const due = await addDelivery(f, admin, 'Homologar integração', yesterday);
  await addDelivery(f, admin, 'Entrega futura', day(1));
  const done = await addDelivery(f, admin, 'Entrega antiga', day(-2));
  await ok(await admin.form(f.a.id,'delivery-status',{ delivery_id:String(done), status:'delivered' }));
  const card = f.card('Preparar integração'), other = f.card('Cartão isolado');
  dbQuery('UPDATE project_cards SET due_date=' + sql(day(-3)) + ' WHERE id=' + other);
  await ok(await associate(admin, f.a, card, 0, due));
  await block(admin, f.a, card, 'Credencial pendente', 'Equipe cliente');
  const privateCard = f.card('Segredo do cliente');
  await ok(await associate(admin, f.a, privateCard, await addFront(f, admin, 'Privada', 'restricted'), due));
  await block(admin, f.a, privateCard, 'Motivo reservado', 'Compras');
  const person = await as(f.viewer);
  for (const path of [portfolio, boardUrl(f.a.id)]) {
    await visit(page, person, path);
    const highlight = next(path === portfolio ? page.locator('article[data-project-board-id="'+f.a.id+'"]') : page);
    for (const text of ['Homologar integração','Líder da integração','Credencial pendente','Equipe cliente']) await expect(highlight).toContainText(text);
    await expect(highlight.locator('time[datetime="'+yesterday+'"]')).toBeVisible();
    for (const text of ['Entrega futura','Entrega antiga','Cartão isolado','Motivo reservado']) await expect(highlight).not.toContainText(text);
  }
});

test('@pw012-empate entrega de menor id vence o empate de datas', async ({ page }) => {
  const { f, admin } = await pilot(), date = day(1);
  await addDelivery(f, admin, 'Zeta fechamentos', date);
  await addDelivery(f, admin, 'Alfa relatórios', date);
  await visit(page, await as(f.viewer), boardUrl(f.a.id));
  await expect(next(page)).toContainText('Zeta fechamentos');
  await expect(next(page)).not.toContainText('Alfa relatórios');
});

test('@pw013-sem-entrega ação de primeira entrega apenas para gestão', async ({ page }) => {
  const { f } = await pilot();
  for (const actor of [f.manager, f.viewer, f.agent]) {
    await visit(page, await as(actor), boardUrl(f.a.id));
    await expect(next(page)).toContainText(/Nenhuma entrega planejada|No delivery planned/i);
    const action = next(page).getByRole('button', { name: /primeira entrega|first delivery/i });
    if (actor === f.manager) {
      await action.click();
      await expect(page.locator('form:has(input[value="delivery"]) input[name="name"]')).toBeFocused();
    } else await expect(action).toHaveCount(0);
  }
});

test('@pw014-entregue marcar entrega atualiza destaque sem mudar cartão isolado', async ({ page }) => {
  const { f, admin } = await pilot(), loose = f.card('Independente');
  await addDelivery(f, admin, 'Implantar', day(1));
  await addDelivery(f, admin, 'Treinar', day(2));
  await visit(page, await as(f.manager), boardUrl(f.a.id));
  await expect(next(page)).toContainText('Implantar');
  await next(page).getByRole('button', { name: /marcar como entregue|mark as delivered/i }).click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(next(page)).toContainText('Treinar');
  await expect(next(page)).not.toContainText('Implantar');
  expect(scalar('SELECT delivery_id FROM project_cards WHERE id='+loose)).toBe('NULL');
});

test('@pw015-aguardando um impedimento ativo com responsável e data, na mesma coluna', async ({ page }) => {
  const { f } = await pilot(), id = f.card('Revisar acesso');
  const actor = await as(f.agent), second = await as(f.manager);
  const start = scalar('SELECT NOW()');
  const fields = { card_id: String(id), reason:'Falta credencial', next_actor:'Tereza · cliente' };
  const responses = await Promise.all([actor.form(f.a.id,'block',fields), second.form(f.a.id,'block',fields)]);
  expect(responses.map(r => r.status()).sort()).toEqual([303,409]);
  const where = 'project_blockers WHERE card_id='+id+' AND resolved_at IS NULL';
  expect(count(where)).toBe(1);
  expect(scalar('SELECT list_id FROM project_cards WHERE id='+id)).toBe(String(f.a.open));
  const started = scalar('SELECT started_at FROM '+where);
  expect(started >= start && started <= scalar('SELECT NOW()')).toBe(true);
  await visit(page, actor, boardUrl(f.a.id,'board')+'&card_id='+id);
  const detail = page.getByRole('dialog',{ name: 'Revisar acesso' });
  for (const text of [fields.reason,fields.next_actor]) await expect(detail).toContainText(text);
  await expect(detail.locator('time[datetime="'+started.replace(' ','T')+'"]')).toBeVisible();
});

test('@pw016-impedimentos destaque, lista e histórico respeitam frente e resolução', async ({ page }) => {
  const { f, admin } = await pilot();
  const a = await addDelivery(f, admin,'Entrega próxima',day(1)), b = await addDelivery(f, admin,'Entrega seguinte',day(2));
  const restricted = await addFront(f, admin, 'Privado','restricted');
  const cards = [];
  for (const [title,reason,front,delivery] of [['Cartão um','Credencial',0,a],['Cartão dois','Material em trânsito',0,b],['Cartão secreto','Segredo',restricted,a]]) {
    const id = f.card(title); cards.push(id);
    await ok(await associate(admin,f.a,id,front,delivery));
    await block(admin,f.a,id,reason,'Parceiro');
  }
  const viewer = await as(f.viewer);
  await visit(page, viewer, boardUrl(f.a.id));
  await expect(next(page)).toContainText('Credencial');
  await expect(next(page)).not.toContainText('Material em trânsito');
  await expect(page.locator('[data-project-blockers]')).toContainText('Material em trânsito');
  await expect(page.locator('body')).not.toContainText('Segredo');
  await next(page).getByRole('link',{ name:'Cartão um' }).click();
  await expect(page.getByRole('dialog',{name:'Cartão um'})).toBeVisible();
  dbQuery("UPDATE users SET first_name='Rosa Almeida' WHERE id="+f.agent.id);
  await ok(await (await as(f.agent)).form(f.a.id,'resolve',{ card_id:String(cards[0]) }));
  const at = scalar('SELECT resolved_at FROM project_blockers WHERE card_id='+cards[0]);
  await page.reload({ waitUntil:'domcontentloaded' });
  const history = page.getByRole('dialog',{name:'Cartão um'});
  await expect(history).toContainText('Rosa Almeida');
  await expect(history.locator('[data-project-resolved-at]')).toHaveAttribute('datetime',at.replace(' ','T'));
  await page.goto(boardUrl(f.a.id),{waitUntil:'domcontentloaded'});
  await expect(next(page)).toContainText(/Nenhum impedimento visível|No visible blockers/i);
  await expect(page.locator('[data-project-blockers]')).not.toContainText('Credencial');
});

test('@pw017-documentacao objetivo, gestor, links e arquivos no escopo adequado', async ({ page }) => {
  const { f, admin } = await pilot();
  dbQuery("UPDATE users SET first_name='Raquel Melo' WHERE id="+f.manager.id);
  await ok(await admin.form(f.a.id,'settings',{objective:'Entregar a integração', manager_id:String(f.manager.id)}));
  const front = await addFront(f,admin,'Implantação','restricted');
  for (const [scope,prefix] of [[0,'Público da equipe'],[front,'Só implantação']]) {
    await ok(await admin.form(f.a.id,'document',{front_id:String(scope),title:prefix+' link',url:'https://example.test/guia'}));
    await ok(await admin.form(f.a.id,'document',{front_id:String(scope),title:prefix+' arquivo',file:{
      name:'instrucoes.txt',mimeType:'text/plain',buffer:Buffer.from(prefix)
    }},true));
  }
  const rejected = await admin.form(f.a.id,'document',{title:'Proibido', file:{name:'exemplo.php', mimeType:'text/plain',buffer:Buffer.from('conteúdo')}},true);
  expect(rejected.status()).toBe(400);
  expect(count('project_documents WHERE board_id='+f.a.id)).toBe(4);
  const manager = await as(f.manager);
  for (const person of [await as(f.viewer),manager]) {
    await visit(page,person,boardUrl(f.a.id));
    for (const text of ['Entregar a integração','Raquel Melo']) await expect(page.locator('[data-project-objective]')).toContainText(text);
    await expect(page.getByRole('link',{name:'Público da equipe link'})).toHaveAttribute('href','https://example.test/guia');
    const common = await page.getByRole('link',{name:'Público da equipe arquivo'}).getAttribute('href');
    expect(await (await person.r.get(common)).text()).toBe('Público da equipe');
    await expect(page.locator('body')).not.toContainText('Só implantação');
  }
  await page.getByRole('link',{name:'Implantação',exact:true}).click();
  await expect(page.getByRole('link',{name:'Só implantação link'})).toHaveAttribute('href','https://example.test/guia');
  const privateUrl = await page.getByRole('link',{name:'Só implantação arquivo'}).getAttribute('href');
  expect(await (await manager.r.get(privateUrl)).text()).toBe('Só implantação');
});

test('@pw018-filtro-frente selecionar e limpar frente conserva os limites do leitor', async ({ page }) => {
  const { f, admin } = await pilot();
  const back = await addFront(f,admin,'Back-end'), implant = await addFront(f,admin,'Implantação');
  const other = await addFront(f,admin,'Reservada','restricted');
  for (const [title,front] of [['Servidor',back],['Migrar',implant],['Comum',0],['Restrito',other]]) {
    await ok(await associate(admin,f.a,f.card(title),front));
  }
  await visit(page,await as(f.viewer),boardUrl(f.a.id,'board'));
  const filters = page.locator('.project-board-filters');
  await filters.locator('summary').click();
  await filters.locator('select[name="front_id"]').selectOption({label:'Back-end'});
  await filters.locator('button[type="submit"]').click();
  const titles = page.locator('article[data-project-card-id] .project-card-title');
  await expect(titles).toHaveText(['Servidor']);
  await filters.getByRole('link',{name:/limpar|clear/i}).click();
  expect((await titles.allTextContents()).map(s=>s.trim()).sort()).toEqual(['Comum','Migrar','Servidor']);
  await expect(filters).not.toContainText('Reservada');
});

async function tasks(f,admin) {
  const workstream = await addFront(f,admin,'Integrações');
  const ids = [];
  for (const n of [6,4,1,3,5,2]) {
    const id = f.card('Tarefa '+n, f.a, f.agent.id);
    ids[n-1] = id;
    await ok(await associate(admin,f.a,id,workstream));
    if (n !== 6) dbQuery('UPDATE project_cards SET due_date='+sql(day(n))+' WHERE id='+id);
  }
  f.card('Tarefa de colega', f.a, f.viewer.id);
  return ids;
}

test('@pw019-sexta abrir a sexta por título em Trabalho e devolver foco à origem', async ({ page }) => {
  const { f, admin } = await pilot();
  await tasks(f,admin);
  await visit(page,await as(f.agent),work);
  const panel = page.locator('[data-work-my-cards]');
  await expect(panel.locator('.work-my-cards-item strong')).toHaveText([1,2,3,4,5].map(n=>'Tarefa '+n));
  await panel.getByRole('button',{name:/ver todas|view all/i}).click();
  const search = panel.getByRole('searchbox');
  await search.fill('Tarefa 6');
  const source = panel.locator('.work-my-cards-item').filter({hasText:'Tarefa 6'});
  await expect(panel.locator('.work-my-cards-item')).toHaveCount(1);
  await source.click();
  const detail = page.getByRole('dialog',{name:'Tarefa 6'});
  await expect(detail).toBeVisible();
  await expect(page).toHaveURL(/page=work/);
  for (const text of [f.name+'A','Integrações']) await expect(detail).toContainText(text);
  const due = detail.getByLabel(/data de vencimento|due date/i);
  await expect(due).toBeVisible();
  await expect(due).toHaveValue('');
  await detail.getByRole('button',{name:/fechar|close/i}).first().click();
  await expect(detail).toBeHidden();
  await expect(search).toHaveValue('Tarefa 6');
  await expect(panel.locator('.work-my-cards-item')).toHaveCount(1);
  await expect(source).toBeFocused();
});

test('@pw020-paginacao seis atribuições sem repetição, validação, vazio e limpeza', async ({ page }) => {
  const { f, admin } = await pilot();
  const ids = await tasks(f,admin), agent = await as(f.agent);
  const url = api('project-my-cards'), get = (s,p) => s.r.get(url+'&page_number='+p);
  const first = await get(agent,1);
  expect(first.status()).toBe(200);
  const a = await first.json();
  expect(a.total).toBe(6);
  expect(a.next_page).toBe(2);
  const b = await (await get(agent,a.next_page)).json();
  expect(b.next_page).toBeNull();
  expect([...a.items,...b.items].map(x=>Number(x.id))).toEqual(ids);
  for (const value of ['0','-1','abc','1.5']) expect((await get(agent,value)).status()).toBe(400);
  expect((await get(await as(f.client),1)).status()).toBe(403);
  const empty = await (await agent.r.get(url+'&q=Inexistente')).json();
  expect(empty).toMatchObject({items:[],total:0,next_page:null});
  await visit(page,agent,work);
  const panel = page.locator('[data-work-my-cards]');
  await panel.getByRole('button',{name:/ver todas|view all/i}).click();
  await panel.getByRole('searchbox').fill('Inexistente');
  await expect(panel).toContainText(/Nenhum cartão encontrado|No matching cards/i);
  await expect(panel.locator('.work-my-cards-item')).toHaveCount(0);
  await panel.getByRole('button',{name:/limpar|clear/i}).click();
  await expect(panel.getByRole('searchbox')).toHaveValue('');
  await expect(panel.locator('.work-my-cards-item')).toHaveCount(5);
  await panel.getByRole('button',{name:/próxima|next/i}).click();
  await expect(panel.locator('.work-my-cards-item strong')).toHaveText(['Tarefa 6']);
});

test('organização no celular usa a frente e a entrega do cartão aberto', async ({ page }) => {
  const { f, admin } = await pilot();
  const front = await addFront(f, admin, 'Implantação');
  const delivery = await addDelivery(f, admin, 'Publicar portal', day(2));
  const card = f.card('Validar acessos');
  await ok(await associate(admin, f.a, card, front, delivery));
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, await as(f.agent), boardUrl(f.a.id, 'board') + '&card_id=' + card);
  const organize = page.locator('[data-card-organization]');
  await organize.locator('summary').click();
  await expect(organize.locator('[name=front_id]')).toHaveValue(String(front));
  await expect(organize.locator('[name=delivery_id]')).toHaveValue(String(delivery));
  await organize.locator('[name=delivery_id]').selectOption('0');
  await organize.locator('form').first().getByRole('button').click();
  await expect.poll(() => scalar('SELECT IFNULL(delivery_id,0) FROM project_cards WHERE id=' + card)).toBe('0');
  expect(scalar('SELECT front_id FROM project_cards WHERE id=' + card)).toBe(String(front));
});
