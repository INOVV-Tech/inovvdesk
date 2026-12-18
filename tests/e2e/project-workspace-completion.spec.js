const { test, expect, request } = require('@playwright/test');
const { randomUUID } = require('crypto');
const { dbQuery, php } = require('./helpers');
const { baseURL } = require('./env');
const { api, boardUrl, fixture, enabled, session, associate, access, insert, count, scalar, sql } = require('./project-workspace-fixtures');

const sessions = [];
async function as(person) {
  const actor = await session(person);
  sessions.push(actor.r);
  return actor;
}
test.afterEach(async () => { for (const context of sessions.splice(0)) await context.dispose(); });
async function pilot() {
  const f = fixture();
  f.admin = await as();
  await enabled(f, f.admin);
  f.writer = await as(f.agent);
  f.id = f.card('Sexta tarefa', f.a, f.agent.id);
  return f;
}
const day = '2026-11-24';
const why = 'Duplicada, tratada no cartão original';
const work = (f, options = {}) => ({card_id:f.id, worked_date:day, minutes:25, operation_id:randomUUID(), ...options});
const movement = (f, extra = {}) => ({card_id:f.id, to_list_id:f.a.done, order:[f.id], ...extra});
const move = (f, extra = {}, actor = f.writer) => actor.post('project-card-move', movement(f, extra));
const column = f => Number(scalar('SELECT list_id FROM project_cards WHERE id='+f.id));
const detail = async (actor,id) => (await actor.detail(id)).json();
const counts = f => ['tickets WHERE project_card_id=', 'project_card_ticket_links WHERE card_id=', 'ticket_time_entries WHERE project_card_id='].map(q => count(q+f.id));
async function success(response) {
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}
const log = async (f,more={}) => success(await f.writer.post('project-card-time',work(f,more)));
const linkSupport = async (f,ticket_id,card_id=f.id) => success(await f.writer.post('project-card-ticket',work(f,{card_id,ticket_mode:'existing',ticket_id})));
const linked = f => Number(scalar('SELECT ticket_id FROM project_card_ticket_links WHERE ended_at IS NULL AND card_id='+f.id));
async function visit(page,actor,path) {
  await page.context().addCookies((await actor.r.storageState()).cookies);
  await page.goto(path,{waitUntil:'domcontentloaded'});
}
const article = (page,f) => page.locator('article[data-project-card-id="'+f.id+'"]');
const panel = page => page.locator('[data-project-completion]');
async function boardMove(page,f,mobile) {
  await page.setViewportSize(mobile ? {width:390,height:844} : {width:1280,height:850});
  await visit(page,f.writer,boardUrl(f.a.id,'board'));
  const card = article(page,f);
  if (mobile) await card.locator('.project-mobile-move').selectOption(String(f.a.done));
  else await card.dragTo(page.locator('.project-column[data-project-list-id="'+f.a.done+'"] .project-cards'));
  await expect(panel(page)).toBeVisible();
}
const support = f => insert("INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id) VALUES (LEFT(REPLACE(UUID(),'-',''),16),'Ticket de suporte',"+f.client.id+','+f.agent.id+','+f.org+', (SELECT MIN(id) FROM statuses))');
const addFront = (f,name) => insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES ("+f.a.id+','+sql(name)+",'restricted')");
async function place(f,front) {
  expect((await associate(f.admin,f.a,f.id,front)).status()).toBe(303);
}
async function period(page,f,actor=f.admin) {
  await visit(page,actor,boardUrl(f.a.id)+'&period_start='+day+'&period_end='+day);
  return page.locator('[data-project-period]');
}
const total = (p,value) => expect(p.locator('[data-period-total]')).toHaveText(String(value));
const row = (p,name,value) => expect(p.locator('[data-period-front]').filter({hasText:name}).locator('[data-minutes]')).toHaveText(String(value));
const events = async (f,kind,actor=f.writer) => (await detail(actor,f.id)).history.filter(e=>e.kind===kind);

for (const mobile of [false,true]) test('@pw043-conclusao '+(mobile?'seletor móvel':'arraste'),async ({page})=>{
  const f=await pilot(), ticket=support(f);
  await success(await f.writer.post('app-log-time',{ticket_id:ticket,duration_minutes:5}));
  const other=f.card('Outro');
  await linkSupport(f,ticket,other); await log(f,{card_id:other});
  await success(await f.writer.post('project-card-ticket',work(f,{ticket_mode:'existing',ticket_id:ticket})));
  expect((await move(f)).status()).toBe(409);
  await boardMove(page,f,mobile);
  for (const label of [/registrar tempo|log time/i,/concluir com justificativa|complete with reason/i,/voltar|back/i])
    await expect(panel(page).getByRole('button',{name:label})).toBeVisible();
  expect(column(f)).toBe(f.a.open);
});

test('@pw044-justificativa texto, autoria e data',async ()=>{
  const f=await pilot();
  for (const value of ['','   ','\u00a0\u2003']) {
    expect((await move(f,{justification:value})).status()).toBe(409);
    expect(column(f)).toBe(f.a.open);
    expect(await events(f,'completed')).toEqual([]);
  }
  await success(await move(f,{justification:why}));
  expect(column(f)).toBe(f.a.done);
  expect(await events(f,'completed')).toEqual([expect.objectContaining({reason:why,actor_id:f.agent.id,created_at:expect.stringMatching(/^\d{4}-\d{2}-\d{2} /)})]);
  expect(counts(f)).toEqual([1,1,0]);
});
test('@pw045-coluna-final marca semântica, repetição e quadro legado',async ()=>{
  const f=await pilot(), named=insert("INSERT INTO project_lists(board_id,name) VALUES ("+f.a.id+",'Concluído')");
  dbQuery("UPDATE project_lists SET name='Validado' WHERE id="+f.a.done);
  await success(await move(f,{to_list_id:named}));
  expect(await events(f,'completed')).toEqual([]);
  await log(f);
  for(let i=0;i<2;i++) await success(await move(f));
  expect(column(f)).toBe(f.a.done);
  expect(await events(f,'completed')).toHaveLength(1);
  expect((await detail(f.writer,f.id)).time.total_minutes).toBe(25);
  const old=f.card('Legado',f.b);
  await success(await f.admin.post('project-card-move',{card_id:old,to_list_id:f.b.done,order:[old]}));
  expect(Number(scalar('SELECT list_id FROM project_cards WHERE id='+old))).toBe(f.b.done);
});
for (const mobile of [false,true]) test('@pw046-voltar '+(mobile?'móvel justificativa':'arraste apontamento'),async ({page})=>{
  const f=await pilot();
  await boardMove(page,f,mobile);
  await panel(page).getByRole('button',{name:/voltar|back/i}).click();
  await page.reload();
  await expect(article(page,f)).toBeVisible();
  expect(column(f)).toBe(f.a.open);
  await boardMove(page,f,mobile);
  dbQuery("CREATE TRIGGER fail_completion BEFORE UPDATE ON project_cards FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='failed movement'");
  try {
    if (mobile) {
      await panel(page).getByRole('button',{name:/concluir com justificativa|complete with reason/i}).click();
      await panel(page).locator('[name=justification]').fill(why);
      await panel(page).getByRole('button',{name:/^confirm(ar)?$/i}).click();
    } else {
      await panel(page).getByRole('button',{name:/registrar tempo|log time/i}).click();
      const form=page.locator('[data-project-time-form]');
      await form.locator('[name=minutes]').fill('25');
      await form.getByRole('button',{name:/^confirm(ar)?$/i}).click();
    }
    await expect(page.locator('[role=alert]:visible').filter({hasText:/.+/}).first()).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-project-list="'+f.a.open+'"] article[data-project-card-id="'+f.id+'"]')).toBeVisible();
    expect(counts(f)).toEqual([0,0,0]);
    expect(await events(f,'completed')).toEqual([]);
  } finally {dbQuery('DROP TRIGGER fail_completion');}
});
test('@pw047-concluir-com-tempo confirmação concorrente e resposta perdida',async ()=>{
  const f=await pilot(), again=await as(f.agent), payload=movement(f,{time:work(f)});
  const results=await Promise.all([f.writer,again].map(async actor=>success(await actor.post('project-card-move',payload))));
  expect(await success(await f.writer.post('project-card-move',payload))).toEqual(results[0]);
  expect(results[1]).toEqual(results[0]);
  expect(results[0]).toMatchObject({ticket_id:expect.any(Number),entry_id:expect.any(Number),total_minutes:25});
  expect(column(f)).toBe(f.a.done);
  expect(counts(f)).toEqual([1,1,1]);
  expect(await events(f,'completed')).toHaveLength(1);
});
test('@pw047-concluir-com-tempo repetir na tela após perder resposta confirmada',async ({page})=>{
  const f=await pilot();
  await boardMove(page,f,true);
  await panel(page).getByRole('button',{name:/registrar tempo|log time/i}).click();
  const form=page.locator('[data-project-time-form]');
  await form.locator('[name=minutes]').fill('25');
  let committed;
  await page.route('**/*action=project-card-move',async route=>{
    const response=await route.fetch();
    committed=await success(response);
    await route.abort('failed');
  },{times:1});
  await form.getByRole('button',{name:/^confirm(ar)?$/i}).click();
  await expect(form.getByRole('alert')).toHaveText(/.+/);
  expect(column(f)).toBe(f.a.done);
  let repeated;
  await page.route('**/*action=project-card-move',async route=>{
    const response=await route.fetch();
    repeated=await success(response);
    await route.fulfill({response});
  },{times:1});
  await form.getByRole('button',{name:/^confirm(ar)?$/i}).click();
  await expect.poll(()=>repeated).toEqual(committed);
  await expect(page.locator('[data-project-list="'+f.a.done+'"] article[data-project-card-id="'+f.id+'"]')).toBeVisible();
  expect(counts(f)).toEqual([1,1,1]);
});
test('@pw048-reabertura Trabalho, avisos e histórico',async ({page})=>{
  const f=await pilot();
  dbQuery('UPDATE project_cards SET due_date=NOW()-INTERVAL 1 DAY WHERE id='+f.id);
  const boot="define('BASE_PATH','/var/www/html'); require BASE_PATH.'/config.php'; require BASE_PATH.'/includes/database.php'; require BASE_PATH.'/includes/functions.php'; require BASE_PATH.'/includes/auth.php';";
  async function pending(n) {
    const queue=await (await f.writer.r.get(api('project-my-cards'))).json();
    expect(queue.items.filter(c=>Number(c.id)===f.id)).toHaveLength(n);
    const alerts=JSON.parse(php(boot+'echo json_encode(array_column(project_card_due_alert_candidates()["overdue"],"id"));'));
    expect(alerts.map(Number).filter(x=>x===f.id)).toHaveLength(n);
  }
  f.card('Outra tarefa aberta',f.a,f.agent.id);
  const panel=page.locator('[data-work-my-cards]');
  const source=panel.locator('[data-open-work-card="'+f.id+'"]');
  async function counters(open,overdue) {
    await expect(panel.locator('[data-work-open-count]')).toHaveText(String(open));
    const badge=panel.locator('.work-my-cards-overdue');
    if(overdue) await expect(badge).toContainText(String(overdue));
    else await expect(badge).toBeHidden();
  }
  await pending(1); await log(f); await visit(page,f.writer,'/index.php?page=work');
  await counters(2,1);
  await panel.getByRole('button',{name:/ver todas|view all/i}).click();
  await panel.getByRole('searchbox').fill('Sexta tarefa');
  await expect(panel.locator('.work-my-cards-item')).toHaveCount(1); await counters(2,1);
  await source.click();
  const finished=page.waitForResponse(r=>r.url().includes('action=project-card-move'));
  await page.locator('[data-complete-task]').click();
  await success(await finished);
  await expect(source).toHaveCount(0); await counters(1,0); await pending(0);
  await page.setViewportSize({width:390,height:844});
  await visit(page,f.writer,boardUrl(f.a.id,'board'));
  const reopened=page.waitForResponse(r=>r.url().includes('action=project-card-move'));
  await article(page,f).locator('.project-mobile-move').selectOption(String(f.a.open));
  await success(await reopened); await pending(1);
  await visit(page,f.writer,'/index.php?page=work'); await expect(source).toBeVisible(); await counters(2,1);
  expect((await detail(f.writer,f.id)).time.total_minutes).toBe(25);
  for (const k of ['completed','reopened']) expect(await events(f,k)).toHaveLength(1);
});
test('@pw049-protecao-historico arquivo, nomes e recusa nos quatro pais',async ({page})=>{
  const f=await pilot(), t=await log(f);
  await success(await move(f)); await success(await move(f,{to_list_id:f.a.open}));
  t.ticket_id=linked(f);
  await visit(page,f.admin,boardUrl(f.a.id,'board'));
  await article(page,f).click();
  const dialog=page.locator('[data-project-card-detail-modal]');
  await expect(dialog.locator('[data-project-action=card-archive]')).toBeVisible();
  async function confirmation(button,name,accept=false) {
    const prompt=page.waitForEvent('dialog').then(async d=>{
      const message=d.message(); if(accept) await d.accept(); else await d.dismiss(); return message;
    });
    await button.click(); expect(await prompt).toContain(name);
  }
  await confirmation(dialog.locator('[data-project-action=card-detail-delete]'),'Sexta tarefa');
  await dialog.locator('button[data-project-action=card-detail-close]').click();
  await confirmation(page.locator('[data-project-action=list-delete][data-project-list-id="'+f.a.open+'"]'),'Aberta');
  await expect(page.locator('[data-project-action=board-archive]')).toBeVisible();
  await confirmation(page.locator('[data-project-action=board-delete]'),f.name+'A');
  await success(await f.admin.post('project-card-archive',{id:f.id,archived:1}));
  await total(await period(page,f),25);
  for (const [action,id] of [['card',f.id],['list',f.a.open],['board',f.a.id]])
    expect((await f.admin.post('project-'+action+'-delete',{id})).status()).toBe(409);
  const ticketPath='/index.php?page=ticket&id='+t.ticket_id;
  async function ticketButton(name) {
    await visit(page,f.admin,ticketPath);
    const button=page.locator('button[name="'+name+'"]');
    const section=page.locator('details').filter({has:button}).last();
    if (await section.getAttribute('open') === null) await section.locator('summary').first().click();
    await expect(button).toBeVisible();
    return button;
  }
  const archive=await ticketButton('archive_ticket');
  page.once('dialog',d=>d.accept()); await archive.click();
  await expect.poll(()=>scalar('SELECT is_archived FROM tickets WHERE id='+t.ticket_id)).toBe('1');
  const permanent=await ticketButton('delete_ticket_permanently');
  await confirmation(permanent,'#'+t.ticket_id+' Sexta tarefa');
  await f.admin.r.post('/index.php?page=ticket&id='+t.ticket_id,{form:{csrf_token:f.admin.csrf,delete_ticket_permanently:'1'}});
  expect(counts(f)).toEqual([1,1,1]); expect(column(f)).toBe(f.a.open);
  await total(await period(page,f),25);
});
test('@pw050-periodo data trabalhada, projeto e sem frente',async ({page})=>{
  const f=await pilot();
  for(const [name,minutes] of [['Back-end',25],['Implantação',35]]) {
    const id=addFront(f,name); await access(f.admin,f.a,id,f.agent,true); await place(f,id);
    await log(f,{minutes});
  }
  await log(f,{worked_date:'2026-11-23',minutes:100});
  const shared=support(f);
  await success(await f.writer.post('app-log-time',{ticket_id:shared,duration_minutes:5}));
  dbQuery("UPDATE ticket_time_entries SET started_at='"+day+" 10:00:00',ended_at='"+day+" 10:05:00' WHERE ticket_id="+shared);
  await enabled(f,f.admin,f.b);
  await success(await f.admin.post('project-card-time',work(f,{card_id:f.card('Fora',f.b),minutes:80})));
  const p=await period(page,f);
  await total(p,60); await row(p,'Back-end',25); await row(p,'Implantação',35);
  await place(f,0); await log(f,{minutes:7}); await page.reload();
  await total(p,67); await row(p,/Sem frente|No workstream/i,7);
});
test('@pw051-frente-historica audiência antes e depois do arquivo',async ({page})=>{
  const f=await pilot(), back=addFront(f,'Back-end'), implant=addFront(f,'Implantação');
  const manager=await as(f.manager);
  for (const [id,minutes] of [[back,25],[implant,35]]) {
    await access(f.admin,f.a,id,f.agent,true); await place(f,id); await log(f,{minutes});
  }
  await access(f.admin,f.a,back,f.agent,false);
  for(const archived of [false,true]) {
    if(archived) await success(await f.admin.post('project-card-archive',{id:f.id,archived:1}));
    const full=await period(page,f); await total(full,60); await row(full,'Back-end',25); await row(full,'Implantação',35);
    const local=await period(page,f,manager); await total(local,60); await row(local,'Back-end',25); await row(local,'Implantação',35);
    expect((await detail(manager,f.id)).time.total_minutes).toBe(60);
    const limited=await period(page,f,f.writer); await total(limited,35); await expect(limited).not.toContainText('Back-end');
    const card=await detail(f.writer,f.id);
    expect(card.time.total_minutes).toBe(35); expect(card.time.entries.map(e=>Number(e.front_id_at_entry))).toEqual([implant]);
  }
});
async function remove(f,t,path,actor) {
  const ticket='/index.php?page=ticket&id='+t.ticket_id;
  const report='/index.php?page=admin&section=reports';
  return actor.r.post(path==='ticket'?ticket:report,{form:{csrf_token:actor.csrf,entry_id:String(t.entry_id),[path==='ticket'?'delete_time_entry':'delete_entry']:'1'},maxRedirects:0});
}
for(const path of ['ticket','report']) test('@pw052-exclusao-horas '+path,async ({page})=>{
  const f=await pilot(), back=addFront(f,'Back-end');
  await access(f.admin,f.a,back,f.agent,true); await place(f,back);
  const t=await log(f); await success(await move(f));
  t.ticket_id=linked(f);
  const actor=path==='ticket'?f.writer:f.admin;
  await total(await period(page,f),25);
  const target=path==='ticket'?'/index.php?page=ticket&id='+t.ticket_id:
    '/index.php?page=admin&section=reports&tab=detailed&organizations[]='+f.org+'&time_range=custom&from_date='+day+'&to_date='+day;
  await visit(page,actor,target);
  const form=page.locator('form').filter({has:page.locator('input[name=entry_id][value="'+t.entry_id+'"]')})
    .filter({has:page.locator('button[name="'+(path==='ticket'?'delete_time_entry':'delete_entry')+'"]')});
  if (path==='ticket') await page.locator('.time-entry-row').filter({has:form}).hover();
  page.once('dialog',d=>d.accept());
  await form.locator('button[type=submit]').click();
  await expect.poll(()=>count('ticket_time_entries WHERE id='+t.entry_id)).toBe(0);
  expect(counts(f)).toEqual([1,1,0]); expect(column(f)).toBe(f.a.done);
  await total(await period(page,f),0);
  expect(await events(f,'time_deleted')).toEqual([expect.objectContaining({card_id:f.id,entry_id:t.entry_id,minutes:25,front_id_at_entry:back,actor_id:path==='ticket'?f.agent.id:f.adminId,created_at:expect.stringMatching(/^\d{4}-/)})]);
  expect((await events(f,'completed'))[0].reason).toBeNull();
  await place(f,0); await access(f.admin,f.a,back,f.agent,false);
  expect(await events(f,'time_deleted')).toEqual([]);
});
test('@pw053-falha-exclusao rollback e dupla permissão',async ()=>{
  const f=await pilot(), back=addFront(f,'Back-end');
  await access(f.admin,f.a,back,f.agent,true); await place(f,back);
  const supportTicket=support(f);
  await linkSupport(f,supportTicket);
  const t=await log(f);
  expect(t.ticket_id).toBe(supportTicket);
  // MEMORY retains the test witness when InnoDB rolls back the audit and deletion.
  dbQuery('CREATE TABLE deletion_witness (entry_id INT PRIMARY KEY) ENGINE=MEMORY');
  dbQuery("DELIMITER //\nCREATE TRIGGER fail_delete BEFORE DELETE ON ticket_time_entries FOR EACH ROW BEGIN IF EXISTS (SELECT 1 FROM project_card_history WHERE kind='time_deleted' AND entry_id=OLD.id) THEN INSERT INTO deletion_witness VALUES (OLD.id); SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='failed after audit'; END IF; END//\nDELIMITER ;");
  try {
    expect((await remove(f,t,'report',f.admin)).status()).toBe(302);
    expect(count('deletion_witness WHERE entry_id='+t.entry_id)).toBe(1);
  } finally {dbQuery('DROP TRIGGER fail_delete; DROP TABLE deletion_witness');}
  const intact=async()=>{expect(scalar('SELECT duration_minutes FROM ticket_time_entries WHERE id='+t.entry_id)).toBe('25');expect(await events(f,'time_deleted',f.admin)).toEqual([]);};
  await intact();
  await access(f.admin,f.a,back,f.agent,false); await remove(f,t,'ticket',f.writer); await intact();
  await access(f.admin,f.a,back,f.agent,true);
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.can_view_time',false) WHERE id="+f.agent.id);
  await remove(f,t,'ticket',f.writer); await intact();
});
test('@pw054-respostas-mover códigos, coluna e ordem',async ()=>{
  const f=await pilot(), viewer=await as(f.viewer), other=f.card('Outra');
  expect((await move(f,{to_list_id:f.b.done})).status()).toBe(400);
  expect((await move(f,{},viewer)).status()).toBe(403);
  expect((await move(f,{card_id:2147483647})).status()).toBe(404);
  const secret=addFront(f,'Oculta'); await associate(f.admin,f.a,other,secret);
  expect((await move(f,{card_id:other,order:[other]})).status()).toBe(404);
  expect((await move(f)).status()).toBe(409); expect(column(f)).toBe(f.a.open);
  await success(await move(f,{justification:why}));
  expect(scalar('SELECT CONCAT_WS("|",list_id,sort_order) FROM project_cards WHERE id='+f.id)).toBe(f.a.done+'|1');
});
test('@pw055-escritas-web método, sessão e CSRF em cada família',async ()=>{
  const f=await pilot(), guest=await request.newContext({baseURL}); sessions.push(guest);
  const viewer=await as(f.viewer), id=f.a.id;
  const families=[
    ['ticket',api('project-card-ticket'),work(f,{ticket_mode:'existing',ticket_id:support(f)})],['time',api('project-card-time'),work(f)],['move',api('project-card-move'),movement(f,{justification:why})],
    ['settings',boardUrl(id),{objective:'Alterado',manager_id:String(f.manager.id)}],
    ['delivery',boardUrl(id),{name:'Teste',owner_id:String(f.manager.id),due_date:day}],
    ['role',boardUrl(id),{user_id:String(f.viewer.id),role:'manager'}],
    ['block',boardUrl(id),{card_id:String(f.id),reason:'Bloqueio',next_actor:'Equipe'}],
    ['document',boardUrl(id),{title:'Guia',url:'https://example.test/guia'}]];
  const states = [
    'COUNT(*) FROM tickets WHERE project_card_id='+f.id,
    'COUNT(*) FROM project_card_ticket_links WHERE card_id='+f.id,
    'COUNT(*) FROM ticket_time_entries WHERE project_card_id='+f.id,
    'COUNT(*) FROM project_card_history WHERE card_id='+f.id,
    'list_id FROM project_cards WHERE id='+f.id,
    'objective FROM project_boards WHERE id='+id,
    'project_role FROM project_board_members WHERE board_id='+id+' AND user_id='+f.viewer.id,
    'COUNT(*) FROM project_deliveries WHERE board_id='+id,
    'COUNT(*) FROM project_documents WHERE board_id='+id,
    'COUNT(*) FROM project_blockers WHERE card_id='+f.id
  ];
  const snapshot=()=>scalar('SELECT JSON_ARRAY('+states.map(q=>'(SELECT '+q+')').join(',')+')');
  const before=snapshot();
  for(const [family,url,payload] of families) {
    const json=url.includes('page=api'), fields=json?payload:{...payload,project_action:family};
    for(const mode of ['get','csrf','guest','viewer']) {
      const actor=mode==='viewer'?viewer:f.admin, r=mode==='guest'?guest:actor.r;
      const csrf=mode==='csrf'?'':actor.csrf;
      const options={maxRedirects:0,headers:{'X-CSRF-Token':csrf}};
      if(mode==='get') await r.get(url,{...options,params:fields});
      else await r.post(url,{...options,[json?'data':'form']:{...fields,csrf_token:csrf}});
      expect(snapshot(),family+' '+mode).toEqual(before);
    }
  }
});
test('@pw056-percurso coordenação e sexta tarefa em Trabalho',async ({page})=>{
  const f=await pilot(), front=addFront(f,'Back-end'); addFront(f,'Implantação');
  await access(f.admin,f.a,front,f.agent,true);
  const due='2026-12-10', title='Homologar integração';
  expect((await f.admin.form(f.a.id,'delivery',{name:title,due_date:due,owner_id:String(f.manager.id)})).status()).toBe(303);
  const delivery=Number(scalar('SELECT id FROM project_deliveries WHERE board_id='+f.a.id));
  await associate(f.admin,f.a,f.id,front,delivery);
  await f.admin.form(f.a.id,'block',{card_id:String(f.id),reason:'Credencial pendente',next_actor:'Raquel Lima'});
  for(let i=1;i<=5;i++) dbQuery('UPDATE project_cards SET due_date=NOW() WHERE id='+f.card('Outra '+i,f.a,f.agent.id));
  const manager=await as(f.manager);
  await visit(page,manager,'/index.php?page=projects');
  const project=page.locator('article[data-project-board-id="'+f.a.id+'"]');
  await expect(project).toContainText(title);
  await project.locator('a.project-board-card-body').click();
  await expect(page).toHaveURL(new RegExp('board_id='+f.a.id+'(?:&|$)'));
  const next=page.locator('[data-project-next-delivery]');
  for(const value of [title,'Credencial pendente','Raquel Lima']) await expect(next).toContainText(value);
  await expect(next.locator('time').first()).toHaveAttribute('datetime',due);
  await visit(page,f.writer,'/index.php?page=work');
  const list=page.locator('[data-work-my-cards]');
  await list.getByRole('button',{name:/ver todas|view all/i}).click();
  await list.getByRole('searchbox').fill('Sexta tarefa');
  await list.locator('[data-open-work-card="'+f.id+'"]').click();
  const dialog=page.locator('[data-project-card-detail-modal]');
  await dialog.getByRole('button',{name:/^concluir tarefa$|^complete task$/i}).click();
  await panel(page).getByRole('button',{name:/registrar tempo|log time/i}).click();
  const form=dialog.locator('[data-project-time-form]');
  await form.locator('[name=minutes]').fill('25'); await form.locator('[name=worked_date]').fill(day);
  await form.getByRole('button',{name:/^confirm(ar)?$/i}).click();
  await expect.poll(()=>column(f)).toBe(f.a.done);
  await visit(page,manager,boardUrl(f.a.id));
  const p=page.locator('[data-project-period]');
  await p.locator('[name=period_start]').fill(day);
  await p.locator('[name=period_end]').fill(day);
  await p.getByRole('button',{name:/aplicar|apply/i}).click();
  await total(p,25); await row(p,'Back-end',25);
});
