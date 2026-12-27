import {eventAppPath,navigate} from './navigation.js';
import {DEMO_COMMUNITY,DEMO_USERS} from '../../packages/testing/seed.js';
import {randomUUID} from 'node:crypto';
import {test,expect,type Page,type Request,type Route} from './fixtures.js';
import {quickJoin} from './quick-join.js';
import type {CommunityEvent} from '../../apps/portal-web/src/modules/EventsPanel.js';

const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return{promise,resolve};};
const detail=(page:Page)=>page.getByRole('region',{name:'活動專頁',exact:true});
function event(letter:string):CommunityEvent{
 const id=randomUUID(),start=Date.now()+2*86400000;
 return{event_id:id,title:`活動重試 ${letter} ${id.slice(0,8)}`,description:`合成活動 ${letter}`,organizer_ref:'20000000-0000-4000-8000-000000000002',organizer_name:'合成活動夥伴',starts_at:new Date(start).toISOString(),ends_at:new Date(start+3600000).toISOString(),mode:'online',location:'合成線上場地',event_kind:'other',topic:null,online_url:null,visibility:'workshop',registration_policy:'community_member',capacity:20,state:'published',aggregate_version:1,attending_count:0,my_rsvp:null,guild_key:null,review_guild_key:null,can_review:false,review_reason:null,banner_url:null,banner_orientation:null,video_url:null,video_mime:null};
}
async function login(page:Page){
 await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');await page.getByRole('button',{name:'登入',exact:true}).click();
 const home=page.getByRole('heading',{name:'動態',exact:true}),join=page.getByRole('region',{name:'快速加入公會',exact:true});await expect(home.or(join)).toBeVisible();if(await join.isVisible())await quickJoin(page);await expect(home).toBeVisible();
}
// Real login/session/site and the built App. Synthetic read resources only;
// this suite does not claim server authorization, history retention or DB facts.
class ReadRoutes{
 readonly a=event('A');readonly b=event('B');readonly released=deferred();readonly requested=deferred();readonly writes:string[]=[];
 readonly notification={notification_id:randomUUID(),title:'開啟需要重新讀取的活動',body:'查看活動內容',created_at:new Date().toISOString(),read_at:new Date().toISOString(),action:{tab:'events',resource_id:this.b.event_id}};
 allowRetry=false;listReads=0;detailReads=0;
 private readonly tasks=new Set<Promise<void>>();private readonly failures:unknown[]=[];
 private readonly installed:Array<{matches:(url:URL)=>boolean;handle:(route:Route)=>Promise<void>}>=[];
 private readonly observe=(request:Request)=>{const url=new URL(request.url());if(url.origin===this.origin&&url.pathname.startsWith('/api/v1/events')&&request.method()!=='GET')this.writes.push(url.pathname);};
 constructor(readonly page:Page,readonly origin:string,readonly failure:'network'|403|404|503){}
 private async route(path:string,run:(route:Route)=>Promise<void>){
  const expected=new URL(path,this.origin);const matches=(url:URL)=>url.origin===expected.origin&&url.pathname===expected.pathname&&url.search===expected.search;
  const handle=(route:Route)=>{const task=(async()=>{if(route.request().method()!=='GET'){await route.fallback();return;}await run(route);})();this.tasks.add(task);void task.then(()=>this.tasks.delete(task),error=>{this.tasks.delete(task);this.failures.push(error);});return task;};
  this.installed.push({matches,handle});await this.page.route(matches,handle);
 }
 async install(){
  this.page.on('request',this.observe);
  await this.route('/api/v1/events',async route=>{this.listReads++;await route.fulfill({json:{items:[this.a]}});});
  await this.route(`/api/v1/events/${this.a.event_id}`,async route=>{await route.fulfill({json:this.a});});
  await this.route(`/api/v1/events/${this.b.event_id}`,async route=>{
   this.detailReads++;
   if(!this.allowRetry){if(this.failure==='network')await route.abort('internetdisconnected');else await route.fulfill({status:this.failure,json:{code:this.failure===403?'forbidden':this.failure===404?'not_found':'temporarily_unavailable',detail:'PRIVATE diagnostic is not UI text'}});return;}
   this.requested.resolve();await this.released.promise;await route.fulfill({json:this.b});
  });
  await this.route('/api/v1/me/notifications?limit=6&offset=0',async route=>{await route.fulfill({json:{items:[this.notification],unread_count:0}});});
 }
 async cleanup(){
  this.released.resolve();try{while(this.tasks.size)await Promise.allSettled([...this.tasks]);for(const {matches,handle}of this.installed)await this.page.unroute(matches,handle);}finally{this.page.off('request',this.observe);}
  expect(this.failures,'route handlers finish and cleanup without swallowed failures').toEqual([]);expect(this.writes,'read retry cannot send an event command').toEqual([]);
 }
}
for(const width of [1280,390])for(const entry of ['path','notification'] as const)test(`${width}px ${entry} detail failure recovers without leaving the event or refreshing the list`,async({page,baseURL})=>{
 await page.setViewportSize({width,height:900});const routes=new ReadRoutes(page,new URL(baseURL!).origin,entry==='path'?503:'network');
 try{
  await routes.install();await login(page);
  if(entry==='path')await page.goto(eventAppPath(`/events/${routes.b.event_id}`));
  else{
   await page.goto(`/#events/${routes.a.event_id}`);await expect(detail(page).getByRole('heading',{name:routes.a.title,exact:true})).toBeVisible();await page.locator('.notification-bell-trigger').click();const notifications=page.getByRole('region',{name:'最近通知',exact:true});await notifications.getByRole('button').filter({has:page.getByText(routes.notification.title,{exact:true})}).click();await expect(notifications).toBeHidden();
  }
  const url=page.url(),timeOrigin=await page.evaluate(()=>performance.timeOrigin);await expect(detail(page).getByText('活動暫時無法載入，請重新讀取。',{exact:false})).toBeVisible();await expect(detail(page)).not.toContainText('找不到這場活動');await expect(detail(page)).not.toContainText('PRIVATE');await expect(detail(page).getByRole('heading',{name:routes.a.title,exact:true})).toHaveCount(0);
  const listReads=routes.listReads,detailReads=routes.detailReads;routes.allowRetry=true;await detail(page).getByRole('button',{name:'重新讀取活動',exact:true}).click();await routes.requested.promise;
  await expect(detail(page).getByText('正在載入活動…',{exact:true})).toBeVisible();await expect(detail(page).getByRole('button',{name:'重新讀取活動',exact:true})).toHaveCount(0);await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);
  expect(routes.detailReads).toBe(detailReads+1);expect(routes.listReads).toBe(listReads);routes.released.resolve();await expect(detail(page).getByRole('heading',{name:routes.b.title,exact:true})).toBeVisible();await expect(page).toHaveURL(url);expect(await page.evaluate(()=>performance.timeOrigin)).toBe(timeOrigin);await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toBeEnabled();expect(routes.writes).toEqual([]);
 }finally{await routes.cleanup();}
});
for(const width of [1280,390])for(const status of [403,404] as const)test(`${width}px detail ${status} stays ambiguous instead of claiming the event exists`,async({page,baseURL})=>{
 await page.setViewportSize({width,height:900});const routes=new ReadRoutes(page,new URL(baseURL!).origin,status);
 try{await routes.install();await login(page);await page.goto(`/#events/${routes.b.event_id}`);await expect(detail(page).getByText('找不到這場活動，或目前無法查看。',{exact:true})).toBeVisible();await expect(detail(page)).not.toContainText('PRIVATE');await expect(detail(page)).not.toContainText(routes.a.title);await expect(detail(page)).not.toContainText(routes.b.title);await expect(detail(page).getByRole('button',{name:'重新讀取活動',exact:true})).toHaveCount(0);await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);}finally{await routes.cleanup();}
});
test('1280px path detail waits for initial list load before reading B once and retrying once',async({page,baseURL})=>{
 await page.setViewportSize({width:1280,height:900});
 const origin=new URL(baseURL!).origin,routes=new ReadRoutes(page,origin,503);
 const directoryStarted=deferred(),directoryHeld=deferred(),directoryTasks=new Set<Promise<void>>();
 let holdDirectory=true,directoryInstalled=false;
 const directoryMatches=(url:URL)=>url.origin===origin&&url.pathname==='/api/v1/guilds/directory';
 const directoryHandle=(route:Route)=>{
  // Every directory read is held, not just the first: other screens read it too, and the list read
  // must be among the held ones for the detail read to have nothing to wait on but the list.
  const task=(async()=>{if(holdDirectory&&route.request().method()==='GET'){directoryStarted.resolve();await directoryHeld.promise;}await route.fallback();})();
  directoryTasks.add(task);void task.then(()=>directoryTasks.delete(task),()=>{directoryTasks.delete(task);});return task;
 };
 try{
  await routes.install();await login(page);
  await page.route(directoryMatches,directoryHandle);directoryInstalled=true;
  await page.goto(eventAppPath(`/events/${routes.b.event_id}`));
  await directoryStarted.promise;
  await page.waitForTimeout(500);
  await expect(detail(page).getByText('正在載入活動…',{exact:true})).toBeVisible();
  expect(routes.detailReads).toBe(0);
  holdDirectory=false;directoryHeld.resolve();
  const url=page.url(),timeOrigin=await page.evaluate(()=>performance.timeOrigin);
  await expect(detail(page).getByText('活動暫時無法載入，請重新讀取。',{exact:false})).toBeVisible();
  await expect(detail(page)).not.toContainText('找不到這場活動');
  await expect(detail(page)).not.toContainText('PRIVATE');
  await expect(detail(page).getByRole('heading',{name:routes.a.title,exact:true})).toHaveCount(0);
  const listReads=routes.listReads,detailReads=routes.detailReads;
  routes.allowRetry=true;
  await detail(page).getByRole('button',{name:'重新讀取活動',exact:true}).click();
  await routes.requested.promise;
  await expect(detail(page).getByText('正在載入活動…',{exact:true})).toBeVisible();
  await expect(detail(page).getByRole('button',{name:'重新讀取活動',exact:true})).toHaveCount(0);
  await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toHaveCount(0);
  expect(routes.detailReads).toBe(detailReads+1);
  expect(routes.listReads).toBe(listReads);
  routes.released.resolve();
  await expect(detail(page).getByRole('heading',{name:routes.b.title,exact:true})).toBeVisible();
  await expect(page).toHaveURL(url);
  expect(await page.evaluate(()=>performance.timeOrigin)).toBe(timeOrigin);
  await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toBeEnabled();
  expect(routes.writes).toEqual([]);
  expect(routes.detailReads).toBe(2);
 }finally{
  holdDirectory=false;directoryHeld.resolve();
  while(directoryTasks.size)await Promise.allSettled([...directoryTasks]);
  if(directoryInstalled)await page.unroute(directoryMatches,directoryHandle);
  await routes.cleanup();
 }
});


test('real events and calendar remain usable before the optional bulletin response arrives',async({page,e2eAuthPool})=>{
 await page.setViewportSize({width:390,height:844});
 const id=randomUUID(),title=`公告獨立載入活動 ${id.slice(0,8)}`,message=`合成活動公告 ${id.slice(0,8)}`;
 await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
   VALUES($1,$2,$3,$4,'合成說明',now()+interval '2 days',now()+interval '2 days 1 hour','online','合成場地','published','open','other')`,[id,DEMO_COMMUNITY,DEMO_USERS[1].user_id,title]);
 await e2eAuthPool.query(`INSERT INTO community_event_bulletins(bulletin_id,event_id,community_id,kind,actor_name,message) VALUES($1,$2,$3,'approved','合成主辦', $4)`,[randomUUID(),id,DEMO_COMMUNITY,message]);
 await login(page);
 const gate=deferred();let held=false,listDelivered=false;
 await page.route(url=>url.pathname==='/api/v1/events/bulletins',async route=>{const response=await route.fetch();held=true;await gate.promise;await route.fulfill({response});});
 await page.route(url=>url.pathname==='/api/v1/events',async route=>{if(route.request().method()!=='GET'){await route.continue();return;}const response=await route.fetch();expect(response.status()).toBe(200);expect((await response.json()).items.some((item:CommunityEvent)=>item.event_id===id)).toBe(true);await route.fulfill({response});listDelivered=true;});
 try{
  await navigate(page,'社群活動');
  const region=page.getByRole('region',{name:'活動發佈區'});
  await expect.poll(()=>held&&listDelivered).toBe(true);
  const card=region.locator('article').filter({has:page.getByRole('heading',{name:title,exact:true})});
  await expect(card).toBeVisible({timeout:4000});
  await expect(region.getByRole('region',{name:'活動行事曆',exact:true})).toBeVisible();
  await expect(region.getByText('目前沒有活動公告。',{exact:true})).toHaveCount(0);
  await expect(region.getByText('正在載入公告…',{exact:true})).toBeVisible();
  await region.getByRole('button',{name:'辦活動',exact:true}).click();
  const name=region.getByLabel('活動名稱',{exact:true});
  await name.fill('公告尚未抵達時的草稿');
  await expect(name).toBeFocused();
  gate.resolve();
  await expect(region.getByText(message,{exact:true})).toBeVisible();
  await expect(name).toHaveValue('公告尚未抵達時的草稿');
  await expect(name).toBeFocused();
 }finally{
  gate.resolve();await page.unrouteAll({behavior:'wait'});
  await e2eAuthPool.query("UPDATE community_events SET state='cancelled' WHERE event_id=$1",[id]);
 }
});


test('bulletin failure retries only announcements without losing an activity draft',async({page,e2eAuthPool})=>{
 await page.setViewportSize({width:390,height:844});
 const id=randomUUID(),title=`公告錯誤活動 ${id.slice(0,8)}`,message=`公告重試成功 ${id.slice(0,8)}`;
 await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
   VALUES($1,$2,$3,$4,'合成說明',now()+interval '2 days',now()+interval '2 days 1 hour','online','合成場地','published','open','other')`,[id,DEMO_COMMUNITY,DEMO_USERS[1].user_id,title]);
 await e2eAuthPool.query(`INSERT INTO community_event_bulletins(bulletin_id,event_id,community_id,kind,actor_name,message) VALUES($1,$2,$3,'approved','合成主辦', $4)`,[randomUUID(),id,DEMO_COMMUNITY,message]);
 await login(page);
 let bulletinReads=0,listReads=0,directoryReads=0,mode:'fail'|'malformed'|'real'='fail';
 page.on('request',request=>{const path=new URL(request.url()).pathname;if(request.method()!=='GET')return;if(path==='/api/v1/events')listReads++;if(path==='/api/v1/guilds/directory')directoryReads++;});
 await page.route(url=>url.pathname==='/api/v1/events/bulletins',async route=>{bulletinReads++;if(mode==='fail')await route.fulfill({status:503,json:{code:'temporarily_unavailable'}});else if(mode==='malformed')await route.fulfill({json:{items:[null]}});else await route.continue();});
 try{
  await navigate(page,'社群活動');
  const region=page.getByRole('region',{name:'活動發佈區'}),announcements=region.getByRole('region',{name:'系統公告欄'});
  await expect(region.getByRole('heading',{name:title,exact:true})).toBeVisible();
  await expect(announcements.getByRole('alert')).toContainText('公告暫時無法載入');
  await expect(announcements.getByText('目前沒有活動公告。',{exact:true})).toHaveCount(0);
  await region.getByRole('button',{name:'辦活動',exact:true}).click();
  const name=region.getByLabel('活動名稱',{exact:true});await name.fill('公告錯誤期間保留草稿');
  const mainReads=[listReads,directoryReads];
  mode='malformed';await announcements.getByRole('button',{name:'重新載入公告',exact:true}).click();
  await expect(announcements.getByRole('alert')).toContainText('回應格式不正確');
  await expect(name).toHaveValue('公告錯誤期間保留草稿');
  await expect(region.getByRole('heading',{name:title,exact:true})).toBeVisible();
  mode='real';await announcements.getByRole('button',{name:'重新載入公告',exact:true}).click();
  await expect(announcements.getByText(message,{exact:true})).toBeVisible();
  await expect(announcements.getByRole('alert')).toHaveCount(0);
  await expect(name).toHaveValue('公告錯誤期間保留草稿');
  expect([listReads,directoryReads]).toEqual(mainReads);expect(bulletinReads).toBe(3);
 }finally{await page.unrouteAll({behavior:'wait'});await e2eAuthPool.query("UPDATE community_events SET state='cancelled' WHERE event_id=$1",[id]);}
});

test('unlisted authorized event starts exactly one detail read without waiting for bulletins',async({page,e2eAuthPool})=>{
 const id=randomUUID(),title=`公告獨立活動深連結 ${id.slice(0,8)}`;
 await e2eAuthPool.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
   VALUES($1,$2,$3,$4,'合成說明',now()+interval '2 days',now()+interval '2 days 1 hour','online','合成場地','published','open','other')`,[id,DEMO_COMMUNITY,DEMO_USERS[1].user_id,title]);
 await login(page);
 const gate=deferred();let held=false,detailReads=0;
 await page.route(url=>url.pathname==='/api/v1/events/bulletins',async route=>{const response=await route.fetch();held=true;await gate.promise;await route.fulfill({response});});
 await page.route(url=>url.pathname==='/api/v1/events',async route=>{
  const response=await route.fetch();const body=await response.json();
  // Keep the real authorization result, but omit the event from the bounded list.
  await route.fulfill({response,json:{...body,items:body.items.filter((item:CommunityEvent)=>item.event_id!==id)}});
 });
 page.on('request',request=>{if(request.method()==='GET'&&new URL(request.url()).pathname===`/api/v1/events/${id}`)detailReads++;});
 try{
  await page.goto(`/#events/${id}`);
  await expect.poll(()=>held).toBe(true);
  await expect(detail(page).getByRole('heading',{name:title,exact:true})).toBeVisible({timeout:4000});
  await expect(detail(page).getByRole('button',{name:'我要參加',exact:true})).toBeEnabled();
  expect(detailReads).toBe(1);
  gate.resolve();await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(detail(page).getByRole('heading',{name:title,exact:true})).toBeVisible();expect(detailReads).toBe(1);
 }finally{gate.resolve();await page.unrouteAll({behavior:'wait'});await e2eAuthPool.query("UPDATE community_events SET state='cancelled' WHERE event_id=$1",[id]);}
});
