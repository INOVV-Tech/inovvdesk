const { test, expect } = require('@playwright/test');
const { dbQuery, php, dockerExec } = require('./helpers');
const { webContainer } = require('./env');
const { api, sql, scalar, count, insert, fixture, session, enabled, access } = require('./project-workspace-fixtures');

const sessions = [];
async function as(person) {
  const s = await session(person);
  sessions.push(s);
  return s;
}
test.afterEach(async () => { for (const s of sessions.splice(0)) await s.r.dispose(); });
const boot = "define('BASE_PATH','/var/www/html'); require BASE_PATH.'/config.php'; require BASE_PATH.'/includes/database.php'; require BASE_PATH.'/includes/functions.php'; require BASE_PATH.'/includes/auth.php';";
const ticketUrl = id => '/index.php?page=ticket&id=' + id;
async function body(s, url) {
  const r = await s.r.get(url);
  expect(r.status()).toBeLessThan(500);
  return r.text();
}

async function sample(supportOnly = false) {
  const f = fixture();
  f.admin = await as();
  await enabled(f, f.admin);
  // All three original ticket readers have broad company access. Origin access varies independently.
  for (const person of [f.agent, f.viewer, f.client]) {
    dbQuery("UPDATE users SET permissions=JSON_SET(permissions,'$.ticket_scope','organization') WHERE id="+person.id);
  }
  f.reader = await as(f.agent);
  f.outside = await as(f.viewer);
  f.customer = await as(f.client);
  f.day = scalar('SELECT DATE_SUB(CURDATE(), INTERVAL 1 DAY)');
  f.fronts = [];
  f.cards = [];
  for (const name of ['Back-end', 'Implantacao']) {
    const front = insert('INSERT INTO project_fronts(board_id,name,visibility) VALUES ('+f.a.id+','+sql(name)+",'restricted')");
    const card = f.card(f.name+name);
    dbQuery('UPDATE project_cards SET front_id='+front+' WHERE id='+card);
    await access(f.admin, f.a, front, f.agent, true);
    f.fronts.push(front);
    f.cards.push(card);
  }
  function ticket(suffix, internal) {
    const origin = internal ? ",audience,project_card_id,project_id,front_id_at_entry" : "";
    const values = internal ? ",'project_internal',"+[f.cards[0],f.a.id,f.fronts[0]].join(',') : "";
    return insert("INSERT INTO tickets(hash,title,user_id,assignee_id,organization_id,status_id,created_at"+origin+
      ") VALUES (LEFT(REPLACE(UUID(),'-',''),16),"+sql(f.name+suffix)+','+[f.client.id,f.viewer.id,f.org].join(',')+
      ",(SELECT MIN(id) FROM statuses),"+sql(f.day)+values+")");
  }
  f.support = ticket('Support', false);
  f.hidden = ticket('Private', true);
  dbQuery('INSERT INTO comments(ticket_id,user_id,content) VALUES ('+[f.support,f.client.id,sql(f.name+'History')].join(',')+')');
  f.entryIds = [];
  for (const [index,minutes] of (supportOnly ? [5,10,20] : [5,25,35]).entries()) {
    const linked = index > 0;
    const origin = linked ? ",'project_internal',"+[f.cards[index-1],f.a.id,f.fronts[index-1]].join(',') : ",'support',NULL,NULL,NULL";
    const ticketId = !supportOnly && index === 1 ? f.hidden : f.support;
    f.entryIds.push(insert("INSERT INTO ticket_time_entries(ticket_id,user_id,started_at,ended_at,duration_minutes,is_manual,summary,audience,project_card_id,project_id,front_id_at_entry) VALUES ("+
      [ticketId,f.manager.id,sql(f.day+' 09:00:00'),"DATE_ADD("+sql(f.day+' 09:00:00')+", INTERVAL "+minutes+" MINUTE)",minutes,1,sql(f.name+'Entry'+minutes)].join(',')+origin+")"));
  }
  f.report = insert("INSERT INTO report_templates(uuid,organization_id,created_by_user_id,title,date_from,date_to,is_draft,rounding_minutes) VALUES (UUID(),"+
    [f.org,f.adminId,sql(f.name+'Report'),sql(f.day),sql(f.day),0,0].join(',')+')');
  f.token = php(boot+'echo create_report_template_share('+f.report+','+f.org+');').trim();
  return f;
}

function report(f, person, ids, minutes) {
  const data = JSON.parse(php(boot+'$_SESSION["user_id"]='+person.id+'; echo json_encode(report_query_time_entries(["selected_orgs"=>['+f.org+'],"range_start"=>"'+f.day+' 00:00:00","range_end"=>"'+f.day+' 23:59:59"],current_user(),true,1));'));
  expect(data.entries.map(row => Number(row.id)).sort((a,b)=>a-b)).toEqual(ids);
  expect(data.totals.minutes).toBe(minutes);
  for (const group of ['by_ticket','by_org','by_agent','by_week','by_source']) {
    expect(Object.values(data[group]).reduce((sum,row) => sum + row.minutes, 0), group).toBe(minutes);
  }
}

async function publicReport(f, s, token = f.token) {
  const html = await body(s,'/index.php?page=report-public&token='+token);
  expect(html).toContain(f.name+'Report');
  const table = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)[1];
  expect(table.match(/<tr\b/g)).toHaveLength(1);
  expect(table).toContain(f.name+'Support');
  expect(table).toContain('5 min');
  expect(html).not.toContain(f.name+'Private');
  const kpis = Array.from(html.matchAll(/class="text-4xl font-bold">([^<]+)</g), m=>m[1].trim());
  expect(kpis.slice(0,2)).toEqual(['5 min','1']);
  const chart = JSON.parse(html.match(/const chartData = (.*);/)[1]);
  expect(chart.datasets[0].data.reduce((sum,n)=>sum+n,0)).toBeCloseTo(0.08);
}

function reportUrl(f, tab) {
  return '/index.php?page=admin&section=reports&export=csv&tab='+tab+'&organizations[]='+f.org+
    '&time_range=custom&from_date='+f.day+'&to_date='+f.day;
}
async function csv(f, durations) {
  for (const [tab, column] of [['detailed', 4], ['worklog',9], ['summary',2]]) {
    const response = await f.reader.r.get(reportUrl(f, tab));
    expect(response.headers()['content-type']).toContain('text/csv');
    const rows = (await response.text()).trim().split(/\r?\n/).slice(1);
    const expected = tab === 'summary' ? [durations.reduce((a,b)=>a+b,0)] : durations;
    expect(rows.map(row=>Number(row.split(',')[column])).sort((a,b)=>a-b), tab).toEqual(expected);
  }
}

async function scheduled(f) {
  // The actual PHP mail transport writes RFC 822 bytes inside this disposable container.
  const path = '/tmp/'+f.name+'-report.eml';
  const capture = code => dockerExec(webContainer,['php','-d',"sendmail_path=/bin/sh -c 'cat > "+path+"'","-r",
    boot+code]);
  const mail = () => dockerExec(webContainer,['cat',path]);
  const verifyMail = async () => {
    const message = mail();
    expect(message).toContain(f.client.email);
    expect(message).toMatch(/>5 min<\/div>/);
    expect(message).not.toMatch(/>(?:25 min|35 min|1h 5min|1\.1h)<\/div>/);
    await publicReport(f, f.customer, message.match(/page=report-public&token=([\da-f]+)/)[1]);
  };
  php(boot+'ensure_report_schedule_columns();');
  dbQuery('UPDATE report_templates SET schedule_enabled=1,schedule_next_due=CURDATE(),schedule_recipients='+sql(f.client.email)+' WHERE id='+f.report);
  capture('process_scheduled_reports();');
  await verifyMail();
  const newest = " FROM report_snapshots WHERE report_template_id="+f.report+" ORDER BY id DESC LIMIT 1";
  expect(JSON.parse(scalar('SELECT kpi_data'+newest)).total_minutes).toBe(5);
  expect(JSON.parse(scalar('SELECT chart_data'+newest)).datasets[0].data.reduce((a,b)=>a+b,0)).toBeCloseTo(0.08);
  dbQuery("INSERT INTO report_snapshots(report_template_id,kpi_data,chart_data) VALUES ("+f.report+",'{\"total_minutes\":65,\"total_tasks\":2,\"team_members\":3}','{}')");
  capture("unlink('"+path+"'); $rt=get_report_template("+f.report+"); send_scheduled_report_email($rt,$rt['date_from'],$rt['date_to']);");
  await verifyMail();
}

test('@pw021-ticket-interno', async () => {
  const f = await sample();
  const old = 'old'+f.name;
  dbQuery("INSERT INTO ticket_shares(ticket_id,created_by,token_hash) VALUES ("+f.hidden+','+f.adminId+',SHA2('+sql(old)+',256))');
  for (const person of [f.viewer,f.client]) {
    for (const [id,label] of [[f.support,'Support'],[f.hidden,'Private']]) {
      dbQuery("INSERT INTO notifications(user_id,ticket_id,type,data) VALUES ("+person.id+','+id+",'new_ticket',JSON_OBJECT('ticket_title',"+sql(f.name+label)+'))');
    }
  }
  const priv = f.name+'Private', common = f.name+'Support';
  expect(await body(f.reader,ticketUrl(f.hidden))).toContain(priv);
  expect(await body(f.reader,'/index.php?page=tickets')).toContain(priv);
  expect(await body(f.reader,api('global-search')+'&q='+f.name)).toContain(priv);
  for (const reader of [f.outside,f.customer]) {
    expect(await body(reader,ticketUrl(f.hidden))).not.toContain(priv);
    expect((await reader.r.get(api('app-ticket-detail')+'&id='+f.hidden)).status()).toBe(404);
    expect(await body(reader,ticketUrl(f.support))).toContain(common);
    for (const surface of ['/index.php?page=tickets',api('global-search')+'&q='+f.name,api('get-notifications')]) {
      const result = await body(reader,surface);
      expect(result,surface).not.toContain(priv);
      expect(result,surface).toContain(common);
    }
    await reader.r.post(ticketUrl(f.hidden),{form:{csrf_token:reader.csrf,create_share_link:'1'}});
    expect(await body(reader,'/index.php?page=ticket-share&token='+old)).not.toContain(priv);
  }
  await f.reader.r.post(ticketUrl(f.hidden),{form:{csrf_token:f.reader.csrf,create_share_link:'1'}});
  expect(count('ticket_shares WHERE ticket_id='+f.hidden)).toBe(1);
  const delivery = dockerExec(webContainer,['php','-d',"sendmail_path=/bin/sh -c 'cat > /tmp/"+f.name+"-due.eml'",'-r',
    boot+"require_once BASE_PATH.'/includes/mailer.php'; $cached_settings=get_settings(); $cached_settings['email_notifications_enabled']='1'; "+
    "$ticket=db_fetch_one('SELECT id,title,hash,assignee_id,NOW() AS due_date FROM tickets WHERE id=?',["+f.hidden+"]); "+
    "send_due_date_reminder($ticket); echo (int)is_file('/tmp/"+f.name+"-due.eml');"]);
  expect(delivery.trim()).toBe('0');

  report(f,f.viewer,[f.entryIds[0]],5);
  await publicReport(f,f.customer);
});

test('@pw022-ticket-suporte', async () => {
  const f = await sample(true);
  dbQuery('UPDATE tickets SET due_date=DATE_SUB(NOW(),INTERVAL 1 DAY),status_id=(SELECT MIN(id) FROM statuses WHERE is_closed=0) WHERE id='+f.support);
  for (const [reader,total] of [[f.reader,35],[f.customer,5]]) {
    const html = await body(reader,ticketUrl(f.support));
    expect(html).toContain(f.name+'History');
    expect(html).toMatch(new RegExp('>\\s*'+total+' min\\s*</span>'));
    const person = reader === f.customer ? f.client : f.agent;
    const queue = JSON.parse(php(boot+'$_SESSION["user_id"]='+person.id+'; echo json_encode(work_queue_items("overdue",current_user(),50));'));
    expect(queue.find(ticket=>Number(ticket.id)===f.support).worked_minutes).toBe(total);
    if (reader === f.customer) {
      expect(html).not.toMatch(/>\s*35 min\s*</);
      expect(html).not.toContain(f.name+'Entry10');
      expect(html).not.toContain(f.name+'Entry20');
    }
  }
});

test('@pw023-linhas-relatorio', async () => {
  const f = await sample();
  report(f,f.agent,f.entryIds,65);
  await access(f.admin,f.a,f.fronts[0],f.agent,false);
  report(f,f.agent,[f.entryIds[0],f.entryIds[2]],40);
});

test('@pw024-relatorio-publico', async () => {
  const f = await sample();
  await publicReport(f,f.customer);
  await publicReport(f,f.admin);
  const old = php(boot+'echo create_report_share('+f.org+','+f.adminId+')["token"];').trim();
  const html = await body(f.admin,'/index.php?page=report-share&token='+old+'&time_range=custom&from_date='+f.day+'&to_date='+f.day);
  expect(html).toContain(f.name+'Support');
  expect(html).toContain('5 min');
  expect(html).not.toContain(f.name+'Private');
  expect(html).not.toContain('35 min');
});

test('@pw025-exportacao', async () => {
  const f = await sample();
  await csv(f,[5,25,35]);
  await access(f.admin,f.a,f.fronts[0],f.agent,false);
  await csv(f,[5,35]);
  const denied = await f.customer.r.get(reportUrl(f,'detailed'));
  expect(denied.headers()['content-type']).not.toContain('text/csv');
});

test('@pw026-agendado', async () => { await scheduled(await sample()); });

test('@pw027-desativado', async () => {
  const f = await sample();
  async function check(canReadBack) {
    const html = await body(f.reader,ticketUrl(f.hidden));
    expect(html.includes(f.name+'Private')).toBe(canReadBack);
    expect(await body(f.customer,ticketUrl(f.hidden))).not.toContain(f.name+'Private');
    report(f,f.agent,canReadBack ? f.entryIds : [f.entryIds[0],f.entryIds[2]],canReadBack ? 65 : 40);
    await publicReport(f,f.customer);
    await csv(f,canReadBack ? [5,25,35] : [5,35]);
    await scheduled(f);
  }
  await check(true);
  dbQuery('UPDATE project_boards SET workspace_enabled=0 WHERE id='+f.a.id);
  await check(true);
  dbQuery('DELETE FROM project_front_members WHERE front_id='+f.fronts[0]+' AND user_id='+f.agent.id);
  await check(false);
  expect(await body(f.admin,ticketUrl(f.hidden))).toContain(f.name+'Private');
});
