const { test, expect } = require('@playwright/test');
const { randomUUID } = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { dbContainer } = require('./env');
const { dbQuery, php } = require('./helpers');
const { boardUrl, fixture, enabled, session, associate, access, insert, count, lines, scalar, sql } = require('./project-workspace-fixtures');

const sessions = [];
async function as(person) {
  const s = await session(person);
  sessions.push(s);
  return s;
}
test.afterEach(async () => { for (const s of sessions.splice(0)) await s.r.dispose(); });
async function pilot(options) {
  const f = fixture(options);
  f.admin = await as();
  await enabled(f, f.admin);
  f.writer = await as(f.agent);
  f.cardId = f.card(f.name+'Task', f.a, f.agent.id);
  dbQuery("UPDATE project_cards SET description='Trabalho previsto' WHERE id="+f.cardId);
  f.front = insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES ("+f.a.id+",'Back-end','restricted')");
  await access(f.admin, f.a, f.front, f.agent, true);
  expect((await associate(f.admin, f.a, f.cardId, f.front)).status()).toBe(303);
  return f;
}
const day = '2026-11-24';
const request = (f, fields={}) => ({card_id:f.cardId, operation_id:randomUUID(), ...fields});
const time = (f, fields={}) => request(f, {worked_date:day, minutes:25, ...fields});
async function post(actor, action, payload, status=200) {
  const r = await actor.post('project-card-'+action, payload);
  expect(r.status(), await r.text()).toBe(status);
  return r.json();
}
const detail = async (s,id) => (await s.detail(id)).json();
function support(f, org=f.org) {
  return insert("INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id) VALUES (LEFT(REPLACE(UUID(),'-',''),16),"+
    [sql(f.name+'Support'),f.client.id,f.agent.id,org,'(SELECT MIN(id) FROM statuses)'].join(',')+')');
}
const linkTo = (f, ticket_id, fields={}) => request(f, {ticket_mode:'existing', ticket_id, ...fields});
const complete = (actor, f, extra={}) => actor.post('project-card-move', {card_id:f.cardId, to_list_id:f.a.done, order:[f.cardId], justification:'', ...extra});
function counts(f) {
  return ['tickets WHERE project_card_id=', 'project_card_ticket_links WHERE card_id=', 'ticket_time_entries WHERE project_card_id='].map(q => count(q+f.cardId));
}
const active = f => Number(scalar('SELECT ticket_id FROM project_card_ticket_links WHERE ended_at IS NULL AND card_id='+f.cardId));
async function open(page, f, surface, mobile=false, onLoading=null) {
  await page.setViewportSize(mobile ? {width:390,height:844} : {width:1280,height:850});
  await page.context().addCookies((await f.writer.r.storageState()).cookies);
  await page.goto(surface==='work' ? '/index.php?page=work' : boardUrl(f.a.id,'board'), {waitUntil:'domcontentloaded'});
  const source = page.locator(surface==='work' ? '[data-open-work-card="'+f.cardId+'"]' : 'article[data-project-card-id="'+f.cardId+'"]');
  await source.click();
  const dialog = page.locator('[data-project-card-detail-modal]');
  if (onLoading) await onLoading(dialog);
  await expect(dialog.getByRole('button',{name:/registrar tempo|log time/i})).toBeVisible();
  return {dialog,source};
}
const logButton = d => d.getByRole('button',{name:/registrar tempo|log time/i});
const linkButton = d => d.getByRole('button',{name:/vincular ticket existente|link existing ticket/i});
const confirm = d => d.getByRole('button',{name:/^confirm(ar)?$/i});
const form = d => d.locator('[data-project-time-form]');
const minutes = d => form(d).locator('[name=minutes]');
const date = d => form(d).locator('[name=worked_date]');
const dismiss = d => form(d).getByRole('button',{name:/voltar|back/i});
for (const surface of ['work','board']) for (const mobile of [false,true]) {
  test('@pw028-previa '+surface+' '+(mobile?'celular':'desktop'), async ({page}) => {
    const f = await pilot();
    const {dialog} = await open(page,f,surface,mobile);
    for (const [button, linking] of [[linkButton(dialog), true], [logButton(dialog), false]]) {
      await button.click();
      for (const label of [f.name, f.name+'A', 'Back-end', f.name+'Task']) await expect(form(dialog)).toContainText(label);
      await expect(form(dialog).locator('[data-time-preview]')).toHaveText([f.name, f.name+'A', 'Back-end', f.name+'Task'].join(' · '));
      await expect(form(dialog).locator('[name=ticket_id]')).toBeVisible({visible: linking});
      await dismiss(dialog).click();
      await expect(button).toBeFocused();
    }
    // D01/A1: time without a usable link stays on the card; linking an existing support ticket stays available.
    const early = surface === 'work' || mobile;
    const ticket = early ? support(f) : null;
    await expect(dialog.locator('[data-time-ticket-pending]')).toBeVisible();
    if (early) {
      await linkButton(dialog).click();
      await form(dialog).locator('[name=ticket_id]').fill(String(ticket));
      await confirm(dialog).click();
      await expect(form(dialog)).toBeHidden();
      expect(active(f)).toBe(ticket);
      await expect(dialog.locator('[data-time-ticket-pending]')).toBeHidden();
      expect(count('ticket_time_entries WHERE project_card_id='+f.cardId)).toBe(0);
    }
    await logButton(dialog).click();
    await minutes(dialog).fill('25');
    await confirm(dialog).click();
    await expect(form(dialog)).toBeHidden();
    await expect(dialog.locator('[data-time-total]')).toHaveText('25');
    expect(count('ticket_time_entries WHERE project_card_id='+f.cardId+' AND ticket_id '+(early ? '='+ticket : 'IS NULL'))).toBe(1);
    expect(count('tickets WHERE project_card_id='+f.cardId)).toBe(0);
  });
}
test('@pw029-nascimento origem obrigatória na primeira inserção', async () => {
  const f = await pilot();
  for (const action of ['ticket','time']) {
    // D01: the internal ticket is born at completion (justification only, or completion with time).
    const id = action==='ticket' ? f.cardId : f.card('Outro');
    dbQuery("UPDATE project_cards SET description='Descrição confirmada' WHERE id="+id);
    await associate(f.admin,f.a,id,f.front);
    dbQuery("INSERT INTO project_card_comments(card_id,author_id,body) VALUES ("+id+","+f.agent.id+",'Segredo')");
    dbQuery("INSERT INTO project_card_attachments(card_id,filename,original_name) VALUES ("+id+",'teste','arquivo')");
    const trigger = 'origin_'+id;
    dbQuery("CREATE TRIGGER "+trigger+" BEFORE INSERT ON tickets FOR EACH ROW SET NEW.title=IF(NEW.audience='project_internal' AND NEW.project_card_id <=> "+id+" AND NEW.project_id <=> "+f.a.id+" AND NEW.front_id_at_entry <=> "+f.front+",NEW.title,NULL)");
    let result;
    try {
      const move = {card_id:id, to_list_id:f.a.done, order:[id]};
      const r = await f.writer.post('project-card-move', action==='ticket' ? {...move, justification:'Sem horas'} : {...move, time:time(f,{card_id:id})});
      expect(r.status(), await r.text()).toBe(200);
      result = await r.json();
    }
    finally { dbQuery('DROP TRIGGER '+trigger); }
    const row = scalar('SELECT CONCAT_WS("|",audience,project_card_id,project_id,front_id_at_entry,description) FROM tickets WHERE id='+result.ticket_id);
    expect(row).toBe(['project_internal',id,f.a.id,f.front,'Descrição confirmada'].join('|'));
    for (const table of ['comments','attachments','notifications']) expect(count(table+' WHERE ticket_id='+result.ticket_id)).toBe(0);
  }
});
test('@pw030-elegibilidade compatibilidade, leitura e arquivo', async ({page}) => {
  const f = await pilot(), id = support(f);
  const choose = (ticket_id) => linkTo(f,ticket_id);
  const old = (await post(f.writer,'ticket',choose(support(f)))).ticket_id;
  const other = insert("INSERT INTO organizations(name) VALUES ('Outra')");
  const archived = support(f);
  dbQuery('UPDATE tickets SET is_archived=1 WHERE id='+archived);
  for (const invalid of [support(f,other),archived]) {
    expect((await f.writer.post('project-card-ticket',choose(invalid))).status()).toBeGreaterThanOrEqual(400);
    expect(active(f)).toBe(old);
  }
  dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.can_view_time',false) WHERE id="+f.agent.id);
  expect((await f.writer.r.get('/index.php?page=ticket&id='+id)).status()).toBe(200);
  await post(f.writer,'ticket',choose(id),403);
  expect(active(f)).toBe(old);
  const g = await pilot({noCompany:true}), compatible=support(g);
  expect((await complete(g.writer,g,{justification:'Sem empresa'})).status()).toBe(200);
  const created = {ticket_id:active(g)};
  expect(scalar('SELECT organization_id IS NULL FROM tickets WHERE id='+created.ticket_id)).toBe('1');
  expect((await g.writer.post('project-card-ticket',linkTo(g,compatible))).status()).toBeGreaterThanOrEqual(400);
  expect(active(g)).toBe(created.ticket_id);
  const manager=await as(g.manager);
  await page.context().addCookies((await manager.r.storageState()).cookies);
  await page.goto(boardUrl(g.a.id));
  const settings=page.locator('[data-project-settings]');
  await settings.locator(':scope > summary').click();
  const company=settings.locator('select[name=organization_id]');
  await expect(company).toBeVisible();
  await expect(company.locator('option[value="'+other+'"]')).toHaveCount(0);
  expect((await manager.form(g.a.id,'settings',{organization_id:String(other)})).status()).toBe(403);
  expect((await g.writer.form(g.a.id,'settings',{organization_id:String(g.org)})).status()).toBe(403);
  expect(scalar('SELECT organization_id IS NULL FROM project_boards WHERE id='+g.a.id)).toBe('1');
  await company.selectOption(String(g.org));
  await settings.getByRole('button',{name:/salvar projeto|save project/i}).click();
  await expect.poll(()=>Number(scalar('SELECT organization_id FROM project_boards WHERE id='+g.a.id))).toBe(g.org);
  expect(scalar('SELECT organization_id IS NULL FROM tickets WHERE id='+created.ticket_id)).toBe('1');
  expect((await post(g.writer,'ticket',linkTo(g,compatible))).ticket_id).toBe(compatible);
});
test('@pw031-dois-dias mesmos lançamentos em cartão e relatório', async ({page}) => {
  const f = await pilot();
  const ids = [];
  for (const [worked_date,value] of [[day,25],['2026-11-25',35]]) {
    const r = await post(f.writer,'time',time(f,{worked_date,minutes:value,user_id:f.adminId}));
    ids.push(r.entry_id);
    expect(scalar("SELECT CONCAT_WS('|',DATE(started_at),duration_minutes,user_id) FROM ticket_time_entries WHERE id="+r.entry_id)).toBe([worked_date,value,f.agent.id].join('|'));
  }
  expect(new Set(ids).size).toBe(2);
  const {dialog} = await open(page,f,'work');
  await expect(dialog.locator('[data-time-total]')).toContainText('60');
  await expect(dialog.locator('[data-time-entries] li')).toHaveCount(2);
  const model = (await detail(f.writer,f.cardId)).time;
  expect(model.entries.map(x=>Number(x.id)).sort((a,b)=>a-b)).toEqual(ids);
  // D01: pre-completion rows are card-only; the support report lists them once completion attaches the ticket
  // (card-only rows in reports arrive with F03-T13, D04).
  expect((await complete(f.writer,f)).status()).toBe(200);
  const boot = "define('BASE_PATH','/var/www/html'); require BASE_PATH.'/config.php'; require BASE_PATH.'/includes/database.php'; require BASE_PATH.'/includes/functions.php'; require BASE_PATH.'/includes/auth.php';";
  const report = JSON.parse(php(boot+'$_SESSION["user_id"]='+f.agent.id+'; echo json_encode(report_query_time_entries(["selected_orgs"=>['+f.org+'],"range_start"=>"'+day+' 00:00:00","range_end"=>"2026-11-25 23:59:59"],current_user(),true,1));'));
  expect(report.entries.map(x=>Number(x.id)).sort((a,b)=>a-b)).toEqual(ids);
  expect(report.totals.minutes).toBe(60);
});
test('@pw032-origem-cartao dois cartões no mesmo ticket de suporte', async () => {
  const f = await pilot(), id=support(f), second=f.card('Segunda');
  const loose = await f.writer.post('app-log-time',{ticket_id:id,duration_minutes:5});
  expect(loose.status(),await loose.text()).toBe(200);
  for (const [card_id,value,front] of [[f.cardId,10,f.front],[second,20,0]]) {
    await post(f.writer,'ticket',linkTo(f,id,{card_id}));
    const r = await post(f.writer,'time',time(f,{card_id,minutes:value}));
    expect((await detail(f.writer,card_id)).time.total_minutes).toBe(value);
    expect(scalar("SELECT CONCAT_WS('|',ticket_id,project_card_id,project_id,COALESCE(front_id_at_entry,0),audience) FROM ticket_time_entries WHERE id="+r.entry_id)).toBe([id,card_id,f.a.id,front,'project_internal'].join('|'));
  }
  expect(count("ticket_time_entries WHERE project_card_id IS NULL AND audience='support' AND duration_minutes=5 AND ticket_id="+id)).toBe(1);
});
test('@pw033-idempotencia reenvio e conflito para ambos os comandos', async () => {
  const f=await pilot(), manager=await as(f.manager);
  const linked = support(f);
  for (const action of ['ticket','time']) {
    const payload = action==='ticket' ? linkTo(f,linked) : time(f), result=await post(f.writer,action,payload);
    expect(await post(f.writer,action,payload)).toEqual(result);
    await post(f.writer,action,{...payload,description:'Outro trabalho'},409);
    // The manager cannot see this support ticket, so linking it is refused; own time stays independent.
    const own=await post(manager,action,payload,action==='ticket'?403:200);
    if (action==='time') expect(own.entry_id).not.toBe(result.entry_id);
  }
  expect(counts(f)).toEqual([0,1,2]);
});
test('@pw033-idempotencia a resposta se perde depois do commit e a tela recupera o mesmo lançamento', async ({page}) => {
  const f=await pilot(), {dialog}=await open(page,f,'work');
  let persisted;
  await page.route('**/*action=project-card-time',async route=>{
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    persisted=await response.json();
    await route.abort('failed');
  },{times:1});
  await logButton(dialog).click();
  await minutes(dialog).fill('25');
  await confirm(dialog).click();
  await expect(form(dialog).getByRole('alert')).toHaveText(/.+/);
  expect(counts(f)).toEqual([0,0,1]);
  const reply=page.waitForResponse(r=>r.url().includes('action=project-card-time'));
  await confirm(dialog).click();
  expect(await (await reply).json()).toEqual(persisted);
  await expect(dialog.locator('[data-time-total]')).toHaveText('25');
  expect(counts(f)).toEqual([0,0,1]);
});
test('@pw034-concorrencia duas sessões bloqueadas sobre o mesmo cartão', async () => {
  const f=await pilot(), manager=await as(f.manager);
  const marker='barrier_'+f.cardId;
  const gate = promisify(execFile)('docker',['exec',dbContainer,'mariadb','-ufoxdesk','-pfoxpass','foxdesk','-e',
    'START TRANSACTION; SELECT id FROM project_cards WHERE id='+f.cardId+' FOR UPDATE; SELECT SLEEP(45) AS '+marker+'; COMMIT']);
  const gateId = () => scalar("SELECT ID FROM information_schema.PROCESSLIST WHERE INFO='SELECT SLEEP(45) AS "+marker+"'");
  let writes;
  try {
    await expect.poll(gateId).toBeTruthy();
    writes=Promise.all([f.writer,manager].map(actor=>actor.post('project-card-time',time(f))));
    await expect.poll(()=>count("information_schema.PROCESSLIST WHERE INFO LIKE 'SELECT%project_cards%FOR UPDATE%' AND INFO NOT LIKE '%PROCESSLIST%'")).toBe(2);
  } finally {
    const id=gateId();
    if (id) dbQuery('KILL QUERY '+Number(id));
    await gate.catch(()=>{});
  }
  for (const r of await writes) expect(r.status(),await r.text()).toBe(200);
  expect(counts(f)).toEqual([0,0,2]);
  expect(lines(dbQuery('SELECT user_id FROM ticket_time_entries WHERE project_card_id='+f.cardId+' ORDER BY user_id')).map(Number)).toEqual([f.agent.id,f.manager.id].sort((a,b)=>a-b));
});
test('@pw035-rollback erro após criar ticket preserva formulário e retry',async ({page})=>{
  const f=await pilot(), {dialog}=await open(page,f,'work');
  await logButton(dialog).click();
  await minutes(dialog).fill('25');
  await date(dialog).fill(day);
  dbQuery("CREATE TRIGGER fail_entry BEFORE INSERT ON ticket_time_entries FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='failure after ticket'");
  try {
    await confirm(dialog).click();
    await expect(form(dialog).getByRole('alert')).toHaveText(/.+/);
    expect(counts(f)).toEqual([0,0,0]);
    await expect(date(dialog)).toHaveValue(day);
    await expect(minutes(dialog)).toHaveValue('25');
  } finally { dbQuery('DROP TRIGGER fail_entry'); }
  await confirm(dialog).click();
  await expect(dialog.locator('[data-time-total]')).toContainText('25');
  expect(counts(f)).toEqual([0,0,1]);
});
test('@pw036-duracao inteiros positivos na tela e no serviço',async ({page})=>{
  const f=await pilot(), {dialog}=await open(page,f,'board');
  await logButton(dialog).click();
  for (const value of ['0','-1','1.5']) {
    await minutes(dialog).fill(value);
    await confirm(dialog).click();
    await expect(form(dialog).getByRole('alert')).toContainText(/inteir.*positiv|positive.*integer/i);
    await expect(form(dialog)).toBeVisible();
    const r=await post(f.writer,'time',time(f,{minutes:value}),400);
    expect(r.error).toMatch(/inteir.*positiv|positive.*integer/i);
    expect(counts(f)).toEqual([0,0,0]);
  }
  await minutes(dialog).fill('1');
  await confirm(dialog).click();
  await expect(dialog.locator('[data-time-total]')).toContainText('1');
  expect(scalar('SELECT duration_minutes FROM ticket_time_entries WHERE project_card_id='+f.cardId)).toBe('1');
});
test('@pw037-sem-financas navegadores e API sem valores financeiros',async ({page})=>{
  const f=await pilot();
  dbQuery('UPDATE users SET cost_rate=7384.39,billable_rate=9467.21 WHERE id='+f.agent.id);
  const r=await post(f.writer,'time',time(f));
  expect(scalar('SELECT cost_rate FROM ticket_time_entries WHERE id='+r.entry_id)).toBe('7384.39');
  const financials=scalar('SELECT CONCAT_WS("|",billable_rate,ROUND(duration_minutes*billable_rate/60,2),ROUND(duration_minutes*cost_rate/60,2),ROUND(duration_minutes*(billable_rate-cost_rate)/60,2)) FROM ticket_time_entries WHERE id='+r.entry_id).split('|');
  expect(financials.map(Number)).toEqual([9467.21,3944.67,3076.83,867.84]);
  const forbidden= /"(?:billable_rate|cost_rate|billable_amount|cost_amount|profit|price|margin|cost|rate)"\s*:|7[., ]?384[.,]39|9[., ]?467[.,]21|3[., ]?944[.,]67|3[., ]?076[.,](?:83|829)|867[.,]84/i;
  const linked=await post(f.writer,'ticket',linkTo(f,support(f)));
  for (const value of [linked,r,await detail(f.writer,f.cardId)]) expect(JSON.stringify(value)).not.toMatch(forbidden);
  for (const surface of ['work','board']) {
    const {dialog}=await open(page,f,surface);
    await expect(dialog.locator('[data-time-total]')).toContainText('25');
    expect(await page.content()).not.toMatch(forbidden);
  }
});
test('@pw038-silencio-cliente histórico e avisos preservados',async ()=>{
  const f=await pilot(), id=support(f), customer=await as(f.client);
  await f.writer.post('app-log-time',{ticket_id:id,duration_minutes:5});
  const history=async()=> (await customer.r.get('/index.php?page=ticket&id='+id)).text();
  const before=count('notifications WHERE user_id='+f.client.id+' AND ticket_id='+id);
  await post(f.writer,'ticket',linkTo(f,id));
  await post(f.writer,'time',time(f));
  const html=await history();
  expect(html).toMatch(/>\s*5 min\s*<\/span>/);
  expect(html).not.toMatch(/>\s*(25|30) min\s*</);
  expect(count('comments WHERE ticket_id='+id)).toBe(0);
  expect(count('notifications WHERE user_id='+f.client.id+' AND ticket_id='+id)).toBe(before);
  const sent=await f.writer.post('app-add-comment',{ticket_id:id,content:'Atualização separada'});
  expect(sent.status(),await sent.text()).toBe(200);
  expect(await history()).toContain('Atualização separada');
});
test('@pw039-transferencia frente de origem e destino após arquivar e pausar',async ()=>{
  const f=await pilot(), other=f.user();
  dbQuery("INSERT INTO project_board_members(board_id,user_id,project_role) VALUES ("+f.a.id+","+other.id+",'contributor')");
  const destination=insert("INSERT INTO project_fronts(board_id,name,visibility) VALUES ("+f.a.id+",'Implantação','restricted')");
  await access(f.admin,f.a,destination,other,true);
  const writer=await as(other);
  expect((await post(f.writer,'time',time(f))).ticket_id).toBeNull();
  expect((await complete(f.writer,f)).status()).toBe(200);
  const old=active(f);
  expect((await f.writer.post('project-card-move',{card_id:f.cardId,to_list_id:f.a.open,order:[f.cardId]})).status()).toBe(200);
  expect((await associate(f.admin,f.a,f.cardId,destination)).status()).toBe(303);
  expect(counts(f)).toEqual([1,1,1]);
  expect((await post(writer,'time',time(f,{ticket_mode:'current'}))).ticket_id).toBeNull();
  expect((await post(writer,'time',time(f,{ticket_mode:'current'}))).ticket_id).toBeNull();
  expect(active(f)).toBe(old);
  expect(counts(f)).toEqual([1,1,3]);
  // A replay of a previously visible aggregate must also respect revocation of any contributing front.
  await access(f.admin,f.a,destination,f.agent,true);
  const replay=time(f,{ticket_mode:'current',minutes:1});
  expect((await post(f.writer,'time',replay)).total_minutes).toBe(76);
  await access(f.admin,f.a,f.front,f.agent,false);
  await post(f.writer,'time',replay,403);
  expect((await detail(f.writer,f.cardId)).time.total_minutes).toBe(51);
  await access(f.admin,f.a,f.front,f.agent,true);
  await access(f.admin,f.a,destination,f.agent,false);
  const audience=async()=>{
    for (const [s,allowed] of [[writer,false],[f.writer,true]]) {
      for (const id of [old]) {
        const r=await s.r.get('/index.php?page=ticket&id='+id,{maxRedirects:0});
        if(allowed) expect(await r.text()).toContain(f.name+'Task');
        else expect(await r.text()).not.toContain(f.name+'Task');
      }
    }
  };
  await audience();
  dbQuery('UPDATE project_cards SET is_archived=1 WHERE id='+f.cardId);
  await audience();
  dbQuery('UPDATE project_boards SET workspace_enabled=0 WHERE id='+f.a.id);
  await audience();
  await post(writer,'time',time(f),403);
  expect(counts(f)).toEqual([1,1,4]);
});
for (const [action,tag] of [['ticket','@pw040-respostas-ticket'],['time','@pw041-respostas-tempo']]) {
  test(tag,async ()=>{
    const f=await pilot(), viewer=await as(f.viewer);
    const payload=action==='ticket' ? linkTo(f,support(f),{user_id:f.viewer.id}) : time(f,{user_id:f.viewer.id});
    const result=await post(f.writer,action,payload);
    if (action==='ticket') expect(result.ticket_id).toBeGreaterThan(0);
    else expect(result.ticket_id).toBeNull();
    if (action==='time') {
      expect(result.total_minutes).toBe(25);
      expect(scalar('SELECT user_id FROM ticket_time_entries WHERE id='+result.entry_id)).toBe(String(f.agent.id));
    }
    await post(f.writer,action,{...payload,operation_id:''},400);
    await post(f.writer,action,{...payload,card_id:true},400);
    if (action==='time') await post(f.writer,action,{...payload,worked_date:'2026-02-31'},400);
    await post(f.writer,action,{...payload,description:'Alterada'},409);
    await post(viewer,action,payload,404);
    await post(viewer,action,{...payload,card_id:f.card('Comum')},403);
    await post(f.writer,action,{...payload,card_id:2147483647},404);
  });
}
for (const surface of ['work','board']) for (const mobile of [false,true]) {
  test('@pw042-estado-dialogo '+surface+' '+(mobile?'celular':'desktop'), async ({page})=>{
    const f=await pilot();
    let release, arrived;
    const pending=new Promise(resolve=>{ release=resolve; });
    const requested=new Promise(resolve=>{ arrived=resolve; });
    await page.route('**/*action=project-card-time',async route=>{
      arrived(); await pending; await route.continue();
    });
    let releaseDetail;
    const loading=new Promise(resolve=>{ releaseDetail=resolve; });
    await page.route('**/*action=project-card-detail*',async route=>{ await loading; await route.continue(); },{times:1});
    const {dialog,source}=await open(page,f,surface,mobile,async dialog=>{
      try {
        await expect(dialog.getByRole('heading')).toContainText(/carregando|loading/i);
        await expect(logButton(dialog)).toBeHidden();
      } finally {releaseDetail();}
    });
    await logButton(dialog).click();
    await minutes(dialog).fill('0');
    await confirm(dialog).click();
    await expect(form(dialog).getByRole('alert')).toHaveText(/.+/);
    await minutes(dialog).fill('25');
    await confirm(dialog).click();
    try {
      await requested;
      await expect(confirm(dialog)).toBeDisabled();
      await expect(form(dialog)).toHaveAttribute('aria-busy','true');
      await expect(dialog.locator('[data-time-total]')).toContainText('0');
      expect(counts(f)).toEqual([0,0,0]);
    } finally {release();}
    await expect(dialog.locator('[data-time-total]')).toContainText('25');
    await expect(logButton(dialog)).toBeFocused();
    await dialog.locator('button[data-project-action=card-detail-close]').click();
    await expect(source).toBeFocused();
  });
}
