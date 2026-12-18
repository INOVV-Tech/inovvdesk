const { test, expect } = require('@playwright/test');
const { dbQuery, php } = require('./helpers');
const { api, boardUrl, sql, scalar, count, insert, lines, fixture, session, activation, enabled, front, delivery, access, associate } = require('./project-workspace-fixtures');

const sessions = [];
async function as(actor) {
  const s = await session(actor);
  sessions.push(s);
  return s;
}
test.afterEach(async () => { for (const s of sessions.splice(0)) await s.r.dispose(); });
const ok = async response => expect(response.status(), await response.text()).toBe(303);
const state = (table, field, id) => scalar(`SELECT ${field} FROM ${table} WHERE id=${Number(id)}`);
const file = contents => ({ name: 'material.txt', mimeType: 'text/plain', buffer: Buffer.from(contents) });

test('@pw001-identidade migração conserva quadro, relações e arquivo', async () => {
  const f = fixture(), admin = await as();
  const first = f.card('Primeiro'), second = f.card('Segundo');
  dbQuery(`UPDATE project_cards SET list_id=${f.a.done} WHERE id=${second};
    INSERT INTO project_board_members (board_id,user_id) VALUES (${f.a.id},${f.manager.id})`);
  const result = await (await admin.upload(first, 'Material anterior à migração')).json();
  expect(result.success).toBe(true);
  const oldUrl = '/index.php?page=project&board_id=' + f.a.id;
  const snapshot = () => dbQuery(`SELECT b.id,l.id,c.id,c.list_id,m.user_id,a.id,a.filename FROM project_boards b
    JOIN project_lists l ON l.board_id=b.id JOIN project_cards c ON c.list_id=l.id
    JOIN project_board_members m ON m.board_id=b.id LEFT JOIN project_card_attachments a ON a.card_id=c.id
    WHERE b.id=${f.a.id} ORDER BY c.id`);
  const before = snapshot();
  expect(lines(before)).toHaveLength(2);
  // Recreate the legacy layout in this fresh, disposable installation.
  for (const table of ['project_blockers','project_documents','project_front_members','project_fronts','project_deliveries']) {
    expect(count(table), 'legacy fixture starts before any pilot data').toBe(0);
  }
  expect(count('project_boards WHERE workspace_enabled=1')).toBe(0);
  dbQuery(`ALTER TABLE project_cards DROP FOREIGN KEY fk_card_front_scope, DROP FOREIGN KEY fk_card_delivery_scope;
    ALTER TABLE project_cards DROP COLUMN front_id, DROP COLUMN delivery_id;
    DROP TABLE project_blockers,project_documents,project_front_members;
    DROP TABLE project_fronts,project_deliveries;
    ALTER TABLE project_board_members DROP COLUMN project_role;
    ALTER TABLE project_lists DROP COLUMN is_done;
    ALTER TABLE project_boards DROP FOREIGN KEY fk_project_parent, DROP COLUMN parent_board_id, DROP COLUMN workspace_enabled, DROP COLUMN manager_id, DROP COLUMN objective`);
  for (let i=0; i<2; i++) {
    await admin.r.get('/upgrade.php');
    expect(state('project_boards','workspace_enabled',f.a.id)).toBe('0');
    expect(state('project_boards','parent_board_id',f.a.id)).toBe('NULL');
    expect(snapshot()).toBe(before);
  }
  expect((await admin.r.get(oldUrl, { maxRedirects: 0 })).status()).toBe(200);
  expect(await (await admin.r.get('/attachment.php?f=uploads/'+result.file.filename)).text()).toBe('Material anterior à migração');
});

test('@pw002-ativacao instalação, atualização e ativação explícita por quadro', async () => {
  const f = fixture({ noCompany: true }), s = await as();
  const counts = () => [count('tickets'), count('ticket_time_entries'), count('project_deliveries'), count('project_front_members')];
  expect(state('project_boards','workspace_enabled',f.a.id)).toBe('0');
  const before = counts();
  dbQuery('ALTER TABLE project_boards CHANGE workspace_enabled saved_workspace_enabled TINYINT(1) NOT NULL DEFAULT 0');
  expect((await s.r.get(boardUrl(f.a.id))).status()).toBe(200);
  dbQuery('UPDATE project_boards SET workspace_enabled=saved_workspace_enabled WHERE saved_workspace_enabled=1; ALTER TABLE project_boards DROP COLUMN saved_workspace_enabled');
  expect(state('project_boards','workspace_enabled',f.a.id)).toBe('0');
  expect(count('project_lists WHERE is_done=1 AND board_id='+f.a.id)).toBe(0);
  for (const field of ['organization_id','manager_id','members_reviewed','final_list_id']) {
    const data = activation(f); delete data[field];
    expect((await s.form(f.a.id,'activate',data)).status()).toBe(400);
    expect(state('project_boards','workspace_enabled',f.a.id)).toBe('0');
  }
  await enabled(f,s);
  expect(state('project_lists','is_done',f.a.done)).toBe('1');
  expect(state('project_boards','organization_id',f.a.id)).toBe('NULL');
  expect(state('project_boards','workspace_enabled',f.b.id)).toBe('0');
  expect(counts()).toEqual(before);
  expect(await (await s.r.get(boardUrl(f.b.id))).text()).not.toContain('data-project-workspace-tabs');
});

test('@pw003-papeis gestão local e administração global', async () => {
  const f=fixture(), s=await as(), target=f.user();
  await enabled(f,s); await enabled(f,s,f.b);
  await ok(await s.form(f.b.id,'settings',{ manager_id: String(f.adminId), objective: 'Anterior' }));
  await ok(await s.form(f.b.id,'role',{ user_id: String(f.manager.id), role: 'viewer' }));
  const manager=await as(f.manager);
  for (const [actor,board,allowed,label] of [[manager,f.a,true,'Um'],[manager,f.b,false,'Dois'],[s,f.a,true,'Três'],[s,f.b,true,'Quatro']]) {
    const role=actor===manager?'contributor':'manager';
    const oldObjective=state('project_boards','objective',board.id);
    expect((await actor.form(board.id,'settings',{objective:label})).status()).toBe(allowed?303:403);
    expect((await actor.form(board.id,'role',{user_id:String(target.id),role})).status()).toBe(allowed?303:403);
    expect(state('project_boards','objective',board.id)).toBe(allowed?label:oldObjective);
    expect(scalar(`SELECT project_role FROM project_board_members WHERE board_id=${board.id} AND user_id=${target.id}`)).toBe(allowed?role:undefined);
  }
});

test('@pw004-matriz leitura, execução e gestão nas escritas reais', async () => {
  const f=fixture(), admin=await as(); await enabled(f,admin);
  const spare=insert(`INSERT INTO project_lists (board_id,name) VALUES (${f.a.id},'Reserva')`);
  for (const [person,execute,manage] of [[f.viewer,false,false],[f.agent,true,false],[f.manager,true,true]]) {
    const actor=await as(person), id=f.card('Original');
    expect((await actor.detail(id)).status()).toBe(200);
    const send=async (action,data,can) => {
      const r=await actor.post(action,data);
      expect(r.status(),action+' '+await r.text()).toBe(can?200:403);
      return r.json();
    };
    await send('project-card-save',{id,title:'Editado'},execute);
    expect(state('project_cards','title',id)).toBe(execute?'Editado':'Original');
    const comment=await send('project-card-comment-save',{card_id:id,body:'Comentário'},execute);
    expect(count('project_card_comments WHERE card_id='+id)).toBe(execute?1:0);
    const list=await send('project-card-checklist-save',{card_id:id,name:'Lista'},execute);
    const checklist=list.id || (await (await admin.post('project-card-checklist-save',{card_id:id,name:'Controle'})).json()).id;
    const item=await send('project-card-checklist-item-save',{checklist_id:checklist,name:'Item'},execute);
    const itemId=item.id || (await (await admin.post('project-card-checklist-item-save',{checklist_id:checklist,name:'Controle'})).json()).id;
    await send('project-card-checklist-item-toggle',{id:itemId,is_checked:1},execute);
    expect(state('project_card_checklist_items','is_checked',itemId)).toBe(execute?'1':'0');
    await send('project-card-checklist-item-delete',{id:itemId},execute);
    expect(count('project_card_checklist_items WHERE id='+itemId)).toBe(execute?0:1);
    await send('project-card-checklist-delete',{id:checklist},execute);
    expect(count('project_card_checklists WHERE id='+checklist)).toBe(execute?0:1);
    const ownComment=comment.id || insert('INSERT INTO project_card_comments(card_id,author_id,body) VALUES ('+id+','+person.id+",'Anterior')");
    await send('project-card-comment-save',{id:ownComment,body:'Revisado'},execute);
    expect(state('project_card_comments','body',ownComment)).toBe(execute?'Revisado':'Anterior');
    await send('project-card-comment-delete',{id:ownComment},execute);
    expect(count('project_card_comments WHERE id='+ownComment)).toBe(execute?0:1);
    expect((await actor.upload(id,'Arquivo da matriz')).status()).toBe(execute?200:403);
    expect(count('project_card_attachments WHERE card_id='+id)).toBe(execute?1:0);
    const att=await (await admin.upload(id,'Controle persistido')).json();
    await send('project-card-attachment-delete',{id:att.attachment.id},execute);
    expect(count('project_card_attachments WHERE id='+att.attachment.id)).toBe(execute?0:1);
    await send('project-list-save',{id:f.a.open,name:'Coluna '+person.id},manage);
    expect(state('project_lists','name',f.a.open)).toBe(manage?'Coluna '+person.id:'Aberta');
    const label='Matriz'+person.id, newMember=f.user();
    for (const [action,data] of [
      ['front',{name:label,visibility:'shared'}],['delivery',{name:label,due_date:'2027-01-03',owner_id:String(f.manager.id)}],
      ['document',{title:label,url:'https://example.test/doc'}],['role',{user_id:String(newMember.id),role:'viewer'}],
      ['settings',{objective:label}],['final-list',{final_list_id:String(spare)}]
    ]) expect((await actor.form(f.a.id,action,data)).status(),action).toBe(manage?303:403);
    expect(state('project_lists','is_done',spare)).toBe(manage?'1':'0');
    expect(state('project_lists','is_done',f.a.done)).toBe(manage?'0':'1');
    if (manage) {
      // F01 D05/E4: a final-column switch is refused while either column holds cards, and changes nothing.
      expect((await actor.form(f.a.id,'final-list',{final_list_id:String(f.a.open)})).status()).toBe(409);
      expect([state('project_lists','is_done',f.a.open),state('project_lists','is_done',spare)]).toEqual(['0','1']);
    }
    expect(count("project_board_members WHERE project_role='viewer' AND board_id="+f.a.id+' AND user_id='+newMember.id)).toBe(manage?1:0);
    expect(count('project_boards WHERE id='+f.a.id+' AND objective='+sql(label))).toBe(manage?1:0);
    for(const table of ['project_fronts','project_deliveries','project_documents']) {
      expect(count(table+' WHERE board_id='+f.a.id+' AND '+(table==='project_documents'?'title':'name')+'='+sql(label))).toBe(manage?1:0);
    }
    expect((await actor.form(f.a.id,'block',{card_id:String(id),reason:'Espera',next_actor:'Equipe'})).status()).toBe(execute?303:403);
    expect(count('project_blockers WHERE card_id='+id+' AND resolved_at IS NULL')).toBe(execute?1:0);
  }
});

for (const role of ['viewer','agent','manager']) test('@pw004-matriz operações de cartão, coluna e projeto como '+role, async ()=>{
  const f=fixture(), admin=await as(); await enabled(f,admin);
  const actor=await as(f[role]), execute=role!=='viewer', manage=role==='manager';
  async function send(action,fields,allowed) {
    const response=await actor.post('project-'+action,fields);
    expect(response.status(), action+' '+await response.text()).toBe(allowed?200:403);
  }
  async function form(action,fields,allowed) {
    expect((await actor.form(f.a.id,action,fields)).status(),action).toBe(allowed?303:403);
  }
  const board=f.a.id, common=f.card('Cartão de controle'), list=insert("INSERT INTO project_lists(board_id,name) VALUES ("+board+",'Controle')");
  await send('card-save',{board_id:board,list_id:f.a.open,title:'Criado'},execute);
  expect(count("project_cards WHERE title='Criado' AND list_id="+f.a.open)).toBe(execute?1:0);
  await send('card-move',{card_id:common,to_list_id:list,order:[common]},execute);
  expect(state('project_cards','list_id',common)).toBe(String(execute?list:f.a.open));
  await send('card-archive',{id:common,archived:1},execute);
  expect(state('project_cards','is_archived',common)).toBe(execute?'1':'0');
  await send('card-delete',{id:common},execute);
  expect(count('project_cards WHERE id='+common)).toBe(execute?0:1);
  await send('list-save',{board_id:board,name:'Nova coluna'},manage);
  expect(count("project_lists WHERE name='Nova coluna' AND board_id="+board)).toBe(manage?1:0);
  await send('list-reorder',{board_id:board,order:[list,f.a.done,f.a.open]},manage);
  expect(state('project_lists','sort_order',list)).toBe(manage?'1':'0');
  await send('list-delete',{id:list},manage);
  expect(count('project_lists WHERE id='+list)).toBe(manage?0:1);
  const user=f.user(), memberFilter='project_board_members WHERE board_id='+board+' AND user_id='+user.id;
  await send('board-member-add',{board_id:board,user_id:user.id},manage);
  expect(count(memberFilter)).toBe(manage?1:0);
  if(!manage) dbQuery("INSERT INTO project_board_members(board_id,user_id) VALUES ("+board+','+user.id+')');
  await send('board-member-remove',{board_id:board,user_id:user.id},manage);
  expect(count(memberFilter)).toBe(manage?0:1);
  const frontId=await front(f,admin,'shared'), deliveryId=await delivery(f,admin), task=f.card('Escopo');
  await form('front-member',{front_id:String(frontId),user_id:String(f.viewer.id),grant:'1'},manage);
  expect(count('project_front_members WHERE front_id='+frontId+' AND user_id='+f.viewer.id)).toBe(manage?1:0);
  await form('delivery-status',{delivery_id:String(deliveryId),status:'delivered'},manage);
  expect(state('project_deliveries','status',deliveryId)).toBe(manage?'delivered':'open');
  await form('card-scope',{card_id:String(task),front_id:String(frontId),delivery_id:String(deliveryId)},execute);
  expect(state('project_cards','front_id',task)).toBe(execute?String(frontId):'NULL');
  expect(state('project_cards','delivery_id',task)).toBe(execute?String(deliveryId):'NULL');
  await ok(await admin.form(board,'block',{card_id:String(task),reason:'Espera',next_actor:'Equipe'}));
  await form('resolve',{card_id:String(task)},execute);
  expect(count('project_blockers WHERE card_id='+task+' AND resolved_at IS NOT NULL AND resolved_by='+f[role].id)).toBe(execute?1:0);
  await send('board-save',{id:board,name:'Projeto editado'},manage);
  expect(state('project_boards','name',board)).toBe(manage?'Projeto editado':f.name+'A');
  await send('board-archive',{id:board,archived:1},manage);
  expect(state('project_boards','is_archived',board)).toBe(manage?'1':'0');
  await send('board-delete',{id:board},manage);
  expect(count('project_boards WHERE id='+board)).toBe(manage?0:1);
});

test('@pw005-empresa membro sincronizado e convites explícitos', async () => {
  const f=fixture(), s=await as(); await enabled(f,s);
  const company=f.user('agent',true);
  php(`define('BASE_PATH',getcwd()); require 'config.php'; require 'includes/database.php'; require 'includes/functions.php'; project_board_sync_company_memberships(${company.id},[${f.org}]);`);
  expect(count(`project_board_members WHERE board_id=${f.a.id} AND user_id=${company.id}`)).toBe(1);
  const restricted=await front(f,s), shared=await front(f,s,'shared'), common=f.card('Comum'), privateCard=f.card('Restrito'), sharedCard=f.card('Equipe');
  await ok(await associate(s,f.a,privateCard,restricted)); await ok(await associate(s,f.a,sharedCard,shared));
  const person=await as(company);
  for(const id of [common,sharedCard]) expect((await person.detail(id)).status()).toBe(200);
  expect((await person.detail(privateCard)).status()).toBe(404);
  await access(s,f.a,restricted,company,true);
  expect((await person.detail(privateCard)).status()).toBe(200);
  await access(s,f.a,restricted,company,false);
  expect((await person.detail(privateCard)).status()).toBe(404);
  for(const actor of [s,await as(f.manager)]) expect((await actor.detail(privateCard)).status()).toBe(200);
});

test('@pw006-revogacao releituras e totais na sessão aberta', async ({page}) => {
  const f=fixture(), s=await as(); await enabled(f,s);
  const restricted=await front(f,s), privateName=f.name+' Privado', commonName=f.name+' Comum';
  const hidden=f.card(privateName,f.a,f.agent.id), common=f.card(commonName,f.a,f.agent.id);
  await ok(await associate(s,f.a,hidden,restricted)); await access(s,f.a,restricted,f.agent,true);
  for(const [id,title] of [[hidden,privateName],[common,commonName]]) {
    await ok(await s.form(f.a.id,'block',{card_id:String(id),reason:title,next_actor:'Equipe'}));
    dbQuery(`INSERT INTO notifications (user_id,type,data) VALUES (${f.agent.id},'project.card.assigned',${sql(JSON.stringify({card_id:id,title}))})`);
  }
  await ok(await s.form(f.a.id,'document',{front_id:String(restricted),title:f.name+' Arquivo',url:'https://example.test/material'}));
  const person=await as(f.agent);
  await page.context().addCookies((await person.r.storageState()).cookies);
  const surfaces=['/index.php?page=work',boardUrl(f.a.id),boardUrl(f.a.id,'board'),api('global-search')+'&q='+f.name,api('app-home'),api('get-notifications')];
  for(const granted of [true,false]) {
    if(!granted) await access(s,f.a,restricted,f.agent,false);
    for(const path of surfaces) {
      const response=await person.r.get(path); const body=await response.text();
      expect(response.status(),path).toBe(200);
      expect(body,path).toContain(commonName);
      if(granted) expect(body,path).toContain(privateName);
      else for(const token of [privateName,f.name+'restricted',f.name+' Arquivo']) expect(body,path).not.toContain(token);
    }
    await page.goto('/index.php?page=work');
    await expect(page.locator('[data-work-my-cards] [data-work-open-count]')).toHaveText(granted?'2':'1');
    await page.goto(boardUrl(f.a.id,'board'));
    await expect(page.locator('.project-column[data-project-list-id="'+f.a.open+'"] .project-list-count')).toHaveText(granted?'2':'1');
    const frontPage=await page.goto(boardUrl(f.a.id,'board')+'&front_id='+restricted);
    expect(frontPage.status()).toBe(granted?200:404);
    const doc=page.getByRole('link',{name:f.name+' Arquivo'});
    if (granted) await expect(doc).toHaveAttribute('href','https://example.test/material');
    else await expect(page.locator('body')).not.toContainText(f.name+' Arquivo');
    expect((await (await person.r.get(api('app-home'))).json()).home.projects.count).toBe(granted?2:1);
    expect((await (await person.r.get(api('get-notification-count'))).json()).unread_count).toBe(granted?2:1);
    expect((await person.detail(hidden)).status()).toBe(granted?200:404);
    const savedLink = await person.r.get(boardUrl(f.a.id,'board')+'&card_id='+hidden);
    expect(savedLink.status()).toBe(granted?200:404);
    if (!granted) expect(await savedLink.text()).not.toContain(privateName);
  }
});

test('@pw007-arquivos links salvos revalidam a origem', async () => {
  const f=fixture(), s=await as(); await enabled(f,s);
  const privateFront=await front(f,s), id=f.card('Protegido');
  await ok(await associate(s,f.a,id,privateFront)); await access(s,f.a,privateFront,f.agent,true);
  const result=await (await s.upload(id,'Bytes privados do cartão')).json();
  const person=await as(f.agent);
  const urls=[['/attachment.php?f=uploads/'+result.file.filename,'Bytes privados do cartão',true]];
  for(const [frontId,bytes] of [[privateFront,'Bytes do documento privado'],[0,'Bytes do documento comum']]) {
    await ok(await s.form(f.a.id,'document',{title:bytes,front_id:String(frontId),file:file(bytes)},true));
    const filename=scalar('SELECT filename FROM project_documents WHERE board_id='+f.a.id+' AND title='+sql(bytes));
    urls.push(['/attachment.php?f=uploads/'+filename,bytes,!!frontId]);
  }
  for(const granted of [true,false]) {
    if(!granted) await access(s,f.a,privateFront,f.agent,false);
    for(const [url,bytes,privateDoc] of urls) {
      const r=await person.r.get(url); expect(r.status()).toBe(granted||!privateDoc?200:403);
      expect(await r.text()).toBe(granted||!privateDoc?bytes:'');
    }
  }
  expect((await person.upload(id,'Novo material')).status()).toBe(404);
  expect(count('project_card_attachments WHERE card_id='+id)).toBe(1);
});

test('@pw008-rotas-leitura projeto e detalhe HTTP', async () => {
  const f=fixture(), s=await as(); await enabled(f,s);
  const card=f.card('Visível'), other=f.card('Oculto',f.b), staff=await as(f.viewer), client=await as(f.client);
  for(const tab of ['general','board']) {
    expect((await staff.r.get(boardUrl(f.a.id,tab),{maxRedirects:0})).status()).toBe(200);
    for(const [actor,id] of [[staff,f.b.id],[client,f.a.id]]) expect((await actor.r.get(boardUrl(id,tab),{maxRedirects:0})).status()).toBe(302);
  }
  expect((await staff.detail(card)).status()).toBe(200); expect((await client.detail(card)).status()).toBe(403);
  const hidden=await staff.detail(other), missing=await staff.detail(2147483647);
  expect(hidden.status()).toBe(404); expect(missing.status()).toBe(404); expect(await hidden.json()).toEqual(await missing.json());
});

test('@pw009-escopo-entidades associações opcionais e pertencimento', async () => {
  const f=fixture(), s=await as(); await enabled(f,s); await enabled(f,s,f.b);
  const aFront=await front(f,s), bFront=await front(f,s,'shared',f.b), aDelivery=await delivery(f,s), bDelivery=await delivery(f,s,f.b);
  const ids=[f.card('Uma'),f.card('Duas')];
  const scope=id=>state('project_cards',"CONCAT(IFNULL(front_id,0),',',IFNULL(delivery_id,0))",id);
  for(const id of ids) {
    expect(scope(id)).toBe('0,0');
    await ok(await associate(s,f.a,id,aFront,aDelivery)); expect(scope(id)).toBe(aFront+','+aDelivery);
  }
  for(const [frontId,deliveryId] of [[bFront,aDelivery],[aFront,bDelivery]]) {
    expect((await associate(s,f.a,ids[0],frontId,deliveryId)).status()).toBe(400);
    expect(scope(ids[0])).toBe(aFront+','+aDelivery);
  }
  await ok(await associate(s,f.a,ids[0],0,0));
  expect(scope(ids[0])).toBe('0,0'); expect(scope(ids[1])).toBe(aFront+','+aDelivery);
});
