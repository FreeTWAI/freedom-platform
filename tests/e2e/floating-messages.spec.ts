import {chatPollClock} from './chat-poll-clock.js';
import {navigate} from './navigation.js';
import {openSettingsPanel,closeSettingsMenu} from './settings-menu-helpers.js';
import {DEFAULT_LAUNCHER_PLACEMENT,LAUNCHER_PLACEMENT_KEY,parseLauncherPlacement,launcherBounds,launcherPoint,snapLauncher,launcherDragPoint,launcherDragStarted} from '../../modules/member-communications/portal/floating-message-placement.js';
import {randomUUID} from 'node:crypto';
import {test,expect,type Page} from './fixtures.js';

const isChatReadPath=(pathname:string)=>/^\/api\/v1\/me\/(?:conversations\/[^/]+|channels\/(?:guild|squad|world)\/[^/]+)\/read$/.test(pathname);

test('idle request counter includes chat receipts but excludes social and notification reads',()=>{
  for(const pathname of ['/api/v1/me/conversations/peer/read','/api/v1/me/channels/world/world/read','/api/v1/me/channels/guild/guild_ai_vibe/read','/api/v1/me/channels/squad/squad-id/read'])expect(isChatReadPath(pathname)).toBe(true);
  for(const pathname of ['/api/v1/social-posts/post-id/read','/api/v1/me/notifications/notice-id/read','/api/v1/me/channels/world/world/messages','/api/v1/me/channels/world/world/read/extra'])expect(isChatReadPath(pathname)).toBe(false);
});

async function login(page:Page){
  await page.goto('/');await expect(page.locator('.floating-messages')).toHaveCount(0);
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();await expect(page.getByRole('button',{name:'設定',exact:true})).toBeVisible();
}

test('chat size controls preserve drafts and fit resized desktop and mobile viewports',async({page})=>{
  await page.setViewportSize({width:1440,height:900});await login(page);
  const panel=page.locator('.floating-message-panel'),bubble=page.locator('.floating-messages');
  await bubble.click();expect((await panel.boundingBox())!.width).toBe(760);expect((await panel.boundingBox())!.height).toBe(760);
  await panel.locator('.chat-list-toolbar').getByRole('button',{name:'開始新對話',exact:true}).click();await panel.getByLabel('搜尋會員',{exact:true}).fill('示範需求者');
  await panel.getByRole('button',{name:'搜尋會員',exact:true}).click();
  await panel.getByRole('button',{name:'傳訊給 示範需求者',exact:true}).click();
  const draft=panel.getByRole('textbox',{name:'寫給 示範需求者 的訊息'});await draft.fill('調整聊天室大小仍保留的草稿');
  await panel.getByRole('button',{name:'調整大小',exact:true}).click();
  const width=panel.getByRole('slider',{name:'聊天室寬度'}),height=panel.getByRole('slider',{name:'聊天室高度'});
  await width.fill('800');await height.fill('700');
  expect((await panel.boundingBox())!.width).toBe(800);expect((await panel.boundingBox())!.height).toBe(700);
  await width.focus();await width.press('ArrowLeft');await expect(width).toHaveValue('780');
  await expect(draft).toHaveValue('調整聊天室大小仍保留的草稿');
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await bubble.click();expect((await panel.boundingBox())!.width).toBe(780);
  await page.setViewportSize({width:768,height:650});
  const box=(await panel.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(768);expect(box.y).toBeGreaterThanOrEqual(0);
  await page.setViewportSize({width:390,height:844});await expect(width).toBeHidden();await expect(height).toBeHidden();
  await expect(panel.getByRole('button',{name:'調整大小',exact:true})).toBeHidden();
  await expect.poll(async()=>Math.round((await panel.boundingBox())!.height)).toBe(844);
  expect((await panel.boundingBox())!.width).toBe(390);await expect(bubble).toBeHidden();
  await expect(draft).toHaveValue('調整聊天室大小仍保留的草稿');await expect(draft).toBeInViewport();
  const send=panel.getByRole('button',{name:'送出',exact:true}),close=panel.getByRole('button',{name:'收合聊天室',exact:true});
  const position=panel.getByRole('button',{name:'入口位置',exact:true});
  await send.focus();await page.keyboard.press('Tab');await expect(position).toBeFocused();
  await page.keyboard.press('Tab');await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');await expect(position).toBeFocused();
  await page.keyboard.press('Shift+Tab');await expect(send).toBeFocused();
  await page.screenshot({path:'test-results/chat-size-controls-phone.png'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.setViewportSize({width:1440,height:900});await expect(width).toHaveValue('780');await expect(height).toHaveValue('700');
  await panel.getByRole('button',{name:'恢復預設大小'}).click();expect((await panel.boundingBox())!.width).toBe(760);expect((await panel.boundingBox())!.height).toBe(760);
  await page.screenshot({path:'test-results/chat-size-controls-desktop.png'});
});

for(const viewport of [{width:390,height:844},{width:768,height:650},{width:1440,height:900}])test(`guild sticker history has reading room at ${viewport.width}×${viewport.height}`,async({page})=>{
  await page.setViewportSize(viewport);
  const channel={kind:'guild',channel_key:'guild_ai_vibe',name:'合成 AI 專案公會'},root='/api/v1/me/channels/guild/guild_ai_vibe';
  const sender='20000000-0000-4000-8000-000000000099',latestId='30000000-0000-4000-8000-000000000003';
  const items=[3,2,1].map(sequence=>({message_id:`30000000-0000-4000-8000-${String(sequence).padStart(12,'0')}`,
    ...channel,sender_ref:sender,sender_name:'合成夥伴',sequence:String(sequence),created_at:`2026-10-01T00:00:0${sequence}Z`,
    body:sequence===2?'貼圖前的文字仍可閱讀':'[貼圖] 你好',...(sequence===2?{}:{sticker:{id:'workshop-v1-hello',label:'你好'}})}));
  let sends=0;
  await page.route(url=>url.pathname==='/api/v1/me/channels'&&url.searchParams.get('kind')==='guild',route=>route.fulfill({json:{items:[{...channel,unread_count:0,last_message_at:items[0].created_at}],unread_count:0,next_offset:null}}));
  await page.route(url=>url.pathname===root+'/messages',route=>{
    if(route.request().method()!=='GET'){sends++;return route.fulfill({status:500,json:{code:'unexpected_test_send'}});}
    return route.fulfill({json:{channel,items,unread_count:0,next_offset:null,retraction_count:'0'}});
  });
  await page.route(url=>url.pathname===root+'/activity',route=>route.fulfill({json:{latest_sequence:'3',unread_count:0,retraction_count:'0'}}));
  await login(page);const panel=page.locator('.floating-message-panel'),launcher=page.locator('.floating-messages');
  await launcher.click();await panel.getByRole('tab',{name:/^公會閒聊/}).click();
  await panel.locator('[data-channel-key="guild_ai_vibe"]').click();
  const log=panel.getByRole('log'),latest=log.locator(`[data-message-id="${latestId}"]`),sticker=latest.getByRole('img',{name:'貼圖：你好',exact:true});
  const draft=panel.getByRole('textbox',{name:'在 合成 AI 專案公會 發言'}),send=panel.getByRole('button',{name:'送出',exact:true});
  await expect(sticker).toBeVisible();await expect.poll(()=>sticker.locator('img').evaluate(node=>node instanceof HTMLImageElement&&node.complete&&node.naturalWidth>0)).toBe(true);
  await expect(sticker).toBeInViewport({ratio:1});
  const logBox=(await log.boundingBox())!,stickerBox=(await sticker.boundingBox())!,panelBox=(await panel.boundingBox())!;
  expect(logBox.height).toBeGreaterThan(stickerBox.height*1.5);
  expect(panelBox.x).toBeGreaterThanOrEqual(0);expect(panelBox.y).toBeGreaterThanOrEqual(0);
  expect(panelBox.x+panelBox.width).toBeLessThanOrEqual(viewport.width);expect(panelBox.y+panelBox.height).toBeLessThanOrEqual(viewport.height);
  if(viewport.width>760){
    expect(panelBox.width).toBe(Math.min(760,viewport.width-32));expect(panelBox.height).toBe(Math.min(760,viewport.height-32));
  }
  // Short screens retain the full sticker; tall screens also show its metadata,
  // reply action and preceding text without asking the member to scroll first.
  if(viewport.height>=844){await expect(latest).toBeInViewport({ratio:1});await expect(log.getByText('貼圖前的文字仍可閱讀',{exact:true})).toBeInViewport({ratio:1});}
  await expect(draft).toBeInViewport({ratio:1});await expect(send).toBeInViewport({ratio:1});
  await panel.screenshot({path:test.info().outputPath('guild-sticker-reading-room.png')});
  await draft.fill('加大後保留的草稿');
  await panel.getByRole('button',{name:'選擇貼圖',exact:true}).click();
  await panel.getByRole('button',{name:'工坊夥伴',exact:true}).click();
  await panel.getByRole('button',{name:'預覽貼圖：你好',exact:true}).click();
  await panel.getByRole('button',{name:'取消預覽',exact:true}).click();
  await panel.getByRole('button',{name:'關閉貼圖',exact:true}).click();
  await expect(draft).toHaveValue('加大後保留的草稿');await expect(send).toBeInViewport({ratio:1});expect(sends).toBe(0);
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(launcher).toBeFocused();
  await launcher.click();await expect(draft).toHaveValue('加大後保留的草稿');await expect(send).toBeInViewport({ratio:1});
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();
  await page.goForward();await expect(panel).toBeVisible();await expect(draft).toHaveValue('加大後保留的草稿');
  await page.goBack();await expect(panel).toBeHidden();expect(sends).toBe(0);
});

test('chat launcher counts chat sources only, does not open history or mark anything read, and refreshes after confirmed inbox changes',async({page})=>{
  let unread=1,fail=false,history=0,writes=0;
  const requests:string[]=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if(request.method()==='POST'&&/conversations|channels.*read/.test(url.pathname))writes++;
    if(/\/conversations\/[^/]+\/messages|\/channels\/[^/]+\/[^/]+\/messages/.test(url.pathname))history++;
    if(/\/(message-unread|conversations|channels|channel-reminders)$/.test(url.pathname))requests.push(request.method()+' '+url.pathname+url.search);
  });
  const badge='GET /api/v1/me/message-unread';
  await page.route('**/api/v1/me/message-unread',route=>fail?route.fulfill({status:503,json:{}}):
    route.fulfill({json:{direct:unread,guild:2*unread,squad:3*unread,world:4*unread}}));
  await page.route(/\/api\/v1\/me\/notifications\?/,route=>route.fulfill({json:{items:[],unread_count:99,next_offset:null}}));
  await login(page);const launcher=page.locator('.floating-messages');await expect(launcher).toHaveAccessibleName('訊息 開啟聊天室，10 則未讀');expect(requests).toEqual([badge]);expect(history).toBe(0);expect(writes).toBe(0);
  unread=0;await page.evaluate(()=>window.dispatchEvent(new Event('freedom-inbox-updated')));await expect(launcher).toHaveAccessibleName('訊息 開啟聊天室');await expect(launcher.locator('.floating-messages-badge')).toHaveCount(0);
  expect(requests).toEqual([badge,badge]);
  fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('freedom-inbox-updated')));await expect(launcher).toHaveAccessibleName('訊息 開啟聊天室，未讀數尚未確認');await expect(launcher.locator('.floating-messages-badge')).toHaveText('?');expect(writes).toBe(0);expect(history).toBe(0);
  expect(requests).toEqual([badge,badge,badge]);
  await launcher.click();await expect(page.locator('.messages-categories')).toBeVisible();await expect(launcher).toBeHidden();await expect(launcher).toHaveAttribute('aria-expanded','true');await expect(page.locator('.game-console')).toHaveCount(0);
});

test('launcher and panel close preserve the persistent inbox across pages and themes at phone, tablet and desktop widths',async({page})=>{
  await login(page);const homeUrl=page.url(),bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  for(const [name,theme] of [['自由工坊－明亮','light'],['自由工坊－夜航','dark'],['自由工坊－敘生','versefolk']]){
    await page.getByRole('button',{name:'設定',exact:true}).click();await openSettingsPanel(page,'appearance');await page.getByRole('menuitemradio',{name,exact:true}).click();await closeSettingsMenu(page);
    for(const width of [320,390,768,1440]){
      await page.setViewportSize({width,height:900});await expect(bubble).toBeVisible();await expect(bubble).toBeInViewport();await bubble.click();await expect(panel).toBeVisible();await expect(bubble).toHaveAttribute('aria-expanded','true');
      const inbox=(await panel.boundingBox())!;
      if(width<=760){
        await expect(bubble).toBeHidden();await expect(panel).toHaveAttribute('aria-modal','true');
        expect(inbox.x).toBe(0);expect(inbox.y).toBe(0);expect(inbox.width).toBe(width);expect(inbox.height).toBe(900);
        await expect(page.locator('.shell')).toHaveJSProperty('inert',true);
        const close=panel.getByRole('button',{name:'收合聊天室',exact:true}),control=(await close.boundingBox())!;
        expect(control.width).toBeGreaterThanOrEqual(44);expect(control.height).toBeGreaterThanOrEqual(44);await expect(close).toBeInViewport();
      }else{
        await expect(bubble).toBeHidden();
        const close=panel.getByRole('button',{name:'收合聊天室',exact:true}),box=(await close.boundingBox())!;expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);await expect(close).toBeInViewport();
        await expect(page.locator('.shell')).toHaveJSProperty('inert',false);
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await expect(panel.getByRole('tab')).toHaveCount(4);await expect(panel.getByRole('tab',{name:/^通知/})).toHaveCount(0);await expect(page.locator('.nav-primary').getByRole('button',{name:'我的訊息'})).toHaveCount(0);
      if([390,768,1440].includes(width))await page.screenshot({path:`test-results/unified-messages-${theme}-${width}.png`});
      await page.keyboard.press('Escape');await expect(panel).toBeHidden();await expect(bubble).toBeFocused();await expect(page.locator('.shell')).toHaveJSProperty('inert',false);await expect(page).toHaveURL(homeUrl);
    }
  }
  await page.setViewportSize({width:1440,height:900});await bubble.click();
  await panel.locator('.chat-list-toolbar').getByRole('button',{name:'開始新對話',exact:true}).click();await panel.getByLabel('搜尋會員',{exact:true}).fill('示範需求者');await panel.getByRole('button',{name:'搜尋會員',exact:true}).click();await panel.getByRole('button',{name:'傳訊給 示範需求者',exact:true}).click();
  const draft=panel.getByRole('textbox',{name:'寫給 示範需求者 的訊息'});await draft.fill('跨頁與收合後保留的草稿');await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();
  await navigate(page,'技能書架');await bubble.click();await expect(draft).toHaveValue('跨頁與收合後保留的草稿');
  await page.setViewportSize({width:390,height:844});await expect(bubble).toBeHidden();await expect(draft).toBeVisible();await page.screenshot({path:'test-results/unified-messages-draft-phone.png'});
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();await expect(bubble).toBeFocused();await expect(page.locator('.community-header')).toBeVisible();
});

async function readFixture(page:Page,kind:'world'|'direct',hold=false){
  const peer='20000000-0000-4000-8000-000000000099',id='30000000-0000-4000-8000-000000000099';
  const participant={user_id:peer,display_name:'合成已讀夥伴',avatar_url:null,last_seen_at:null,is_online:false};
  const message={message_id:id,sender_ref:peer,recipient_ref:'20000000-0000-4000-8000-000000000001',sender_name:participant.display_name,body:'合成已讀邊界',sequence:'1',kind:'world',channel_key:'world',created_at:'2026-10-01T00:00:00Z',read_at:null};
  let release!:()=>void,acknowledged!:()=>void,unread=1,reads=0,histories=0;
  const gate=new Promise<void>(resolve=>{release=resolve}),ack=new Promise<void>(resolve=>{acknowledged=resolve});
  if(!hold)release();
  const root=kind==='world'?'/api/v1/me/channels/world/world':`/api/v1/me/conversations/${peer}`;
  await page.route(url=>url.pathname===root+'/messages',async route=>{
    histories++;
    await route.fulfill({json:kind==='world'?{channel:{kind:'world',channel_key:'world',name:'世界聊天'},items:[message],unread_count:unread,next_offset:null}:{participant,can_send:true,items:[message],unread_count:unread,next_offset:null}});
  });
  await page.route(url=>url.pathname===root+'/activity',route=>route.fulfill({json:kind==='world'?{latest_sequence:'1',unread_count:unread}:{last_message_id:id,unread_count:unread,can_send:true}}));
  if(kind==='direct')await page.route(url=>url.pathname==='/api/v1/me/conversations',route=>route.fulfill({json:{items:[{participant,can_send:true,last_message:message,unread_count:unread}],unread_count:unread,next_offset:null}}));
  await page.route(url=>url.pathname===root+'/read',async route=>{
    reads++;await gate;unread=0;
    await route.fulfill({json:kind==='world'?{read_sequence:'1',read_at:'2026-10-01T00:00:01Z'}:{user_id:peer,read_at:'2026-10-01T00:00:01Z',updated_count:1}});acknowledged();
  });
  return {release,ack,counts:()=>({reads,histories})};
}

test('closed history stays idle and legacy inbox/popout links open the same panel',async({page,request,baseURL})=>{
  const sender=await request.post('/api/v1/auth/login',{data:{email:'reviewer@local.test',password:'freedom-local-demo'},headers:{Origin:baseURL!}});
  expect(sender.status()).toBe(200);const {csrf_token}=await sender.json();
  const body=`收合前可見的未讀訊息 ${randomUUID()}`;
  const sent=await request.post('/api/v1/me/channels/world/world/messages',{data:{body},headers:{Origin:baseURL!,'X-CSRF-Token':csrf_token,'Idempotency-Key':randomUUID()}});
  expect(sent.status()).toBe(201);
  const message=await sent.json();
  let history=0,reads=0;
  page.on('request',request=>{const url=new URL(request.url());if(/channels\/world\/world\/messages$/.test(url.pathname))history++;if(request.method()==='POST'&&isChatReadPath(url.pathname))reads++;});
  await login(page);const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  // The visible initial read and its count refresh must finish before measuring
  // closed-panel idleness; the textbox can render before history/read settles.
  const initialRead=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.endsWith('/channels/world/world/read'));
  await bubble.click();await panel.getByRole('tab',{name:/世界聊天/}).click();
  await expect(panel.getByRole('log')).toContainText(body);
  const acknowledged=await initialRead;expect(acknowledged.status()).toBe(200);
  expect(acknowledged.request().postDataJSON()).toEqual({through_message_id:message.message_id});
  await expect(panel.getByText('正在同步已讀…',{exact:true})).toBeHidden();
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();const before={history,reads};
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForTimeout(1300);expect({history,reads}).toEqual(before);
  await page.goto('/#messages');await expect(panel).toBeVisible();await expect(bubble).toBeHidden();await expect(page.locator('.member-messages')).toHaveCount(1);
  await page.goto('/?game-console=popout&scope=legacy-fixture');await expect(panel).toBeVisible();await expect(page).toHaveURL(/\/#me\/messages$/);await expect(page.locator('.game-console')).toHaveCount(0);
});

for(const kind of ['world','direct'] as const)test(`a delayed ${kind} read acknowledgement after collapse starts no hidden history refresh`,async({page})=>{
  const fixture=await readFixture(page,kind,true);
  try{
    await login(page);const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
    await bubble.click();
    if(kind==='world')await panel.getByRole('tab',{name:/世界聊天/}).click();
    else await panel.getByRole('list',{name:'對話列表'}).getByRole('button',{name:/合成已讀夥伴/}).click();
    await expect.poll(()=>fixture.counts().reads).toBe(1);
    await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();const before=fixture.counts();
    fixture.release();await fixture.ack;
    await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForTimeout(1300);expect(fixture.counts()).toEqual(before);
    await bubble.click();await expect(panel).toBeVisible();
    await expect.poll(()=>fixture.counts().histories).toBeGreaterThan(before.histories);
    expect(fixture.counts().reads).toBe(1);
  }finally{fixture.release();}
});

test('one direct read refreshes the filtered bell once and clears only the chat count',async({page})=>{
  const fixture=await readFixture(page,'direct');
  let previews=0,reminders=0;
  await page.route('**/api/v1/site?projection=flags',async route=>{const response=await route.fetch();await route.fulfill({response,json:{...await response.json(),notification_preferences_enabled:true}});});
  await page.route('**/api/v1/me/notifications?limit=6&offset=0',route=>{
    if(fixture.counts().reads)previews++;
    return route.fulfill({json:{items:[],unread_count:99}});
  });
  await page.route('**/api/v1/me/notification-preferences/reminders?view=count',route=>{
    if(fixture.counts().reads)reminders++;
    return route.fulfill({json:{unread_count:reminders?3:2}});
  });
  await page.route('**/api/v1/me/message-unread',route=>route.fulfill({json:{direct:fixture.counts().reads?0:1,guild:0,squad:0,world:0}}));
  await login(page);
  const bell=page.locator('.notification-bell-trigger'),chat=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  await expect(bell).toHaveAccessibleName('通知，2 則未讀');
  await expect(chat).toHaveAccessibleName('訊息 開啟聊天室，1 則未讀');await chat.click();
  await panel.getByRole('list',{name:'對話列表'}).getByRole('button',{name:/合成已讀夥伴/}).click();
  await expect(panel.getByRole('tab',{name:/私人訊息/})).toContainText('沒有未讀');
  await expect(bell).toHaveAccessibleName('通知，3 則未讀');
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();
  await expect(chat).toHaveAccessibleName('訊息 開啟聊天室');
  expect({reads:fixture.counts().reads,previews,reminders}).toEqual({reads:1,previews:1,reminders:1});
});

test('a direct read ACK refreshes list totals after a newer manual thread read',async({page})=>{
  const fixture=await readFixture(page,'direct',true);
  try{
    await login(page);const panel=page.locator('.floating-message-panel');
    await page.locator('.floating-messages').click();
    await panel.getByRole('list',{name:'對話列表'}).getByRole('button',{name:/合成已讀夥伴/}).click();
    await expect.poll(()=>fixture.counts().reads).toBe(1);
    const draft=panel.getByRole('textbox',{name:'寫給 合成已讀夥伴 的訊息'});
    await draft.fill('讀取競態保留草稿');
    const before=fixture.counts().histories;
    await panel.getByRole('button',{name:'重新讀取訊息',exact:true}).click();
    await expect.poll(()=>fixture.counts().histories).toBeGreaterThan(before);
    await expect(panel.getByRole('button',{name:'重新讀取訊息',exact:true})).toHaveAttribute('aria-disabled','false');
    fixture.release();await fixture.ack;
    await expect(panel.getByRole('tab',{name:/私人訊息/})).toContainText('沒有未讀');
    await expect(draft).toHaveValue('讀取競態保留草稿');
    expect(fixture.counts().reads).toBe(1);
  }finally{fixture.release();}
});

test('pending direct receipts reconcile every eight seconds without waking the inbox or resetting idle polling',async({page})=>{
  await page.clock.install({time:new Date('2026-10-09T12:00:00Z')});
  await page.clock.pauseAt(new Date('2026-10-09T12:00:01Z'));
  const peer='20000000-0000-4000-8000-000000000099',owner='20000000-0000-4000-8000-000000000001';
  const root=`/api/v1/me/conversations/${peer}`,participant={user_id:peer,display_name:'合成回條夥伴',avatar_url:null,last_seen_at:null,is_online:false};
  const rows=[2,1].map(n=>({message_id:`30000000-0000-4000-8000-00000000000${n}`,sender_ref:owner,recipient_ref:peer,
    body:`合成回條 ${n}`,created_at:`2026-10-04T00:00:0${n}.000000Z`,read_at:null as string|null,retracted_at:null}));
  let second=0,notices=1;
  const history:number[]=[],lists:number[]=[],badges:number[]=[],legacy:number[]=[],bell:number[]=[],reminders:number[]=[];
  await page.route('**/api/v1/site?projection=flags',async route=>{const response=await route.fetch();await route.fulfill({response,json:{...await response.json(),notification_preferences_enabled:true}});});
  await page.route('**/api/v1/me/notifications?*',route=>{bell.push(second);return route.fulfill({json:{items:[],unread_count:20}});});
  await page.route('**/api/v1/me/notification-preferences/reminders?view=count',route=>{reminders.push(second);return route.fulfill({json:{unread_count:notices}});});
  await page.route('**/api/v1/me/message-unread',route=>{badges.push(second);return route.fulfill({json:{direct:0,guild:0,squad:0,world:0}});});
  page.on('request',request=>{if(request.url().endsWith('/channel-reminders'))legacy.push(second);});
  await page.route('**/api/v1/me/conversations?*',route=>{
    (new URL(route.request().url()).searchParams.get('limit')==='1'?legacy:lists).push(second);
    return route.fulfill({json:{items:[{participant,can_send:true,last_message:rows[0],unread_count:0}],unread_count:0,next_offset:null}});
  });
  await page.route(url=>url.pathname===root+'/activity',route=>route.fulfill({json:{last_message_id:rows[0].message_id,last_outgoing:rows[0],unread_count:0,can_send:true}}));
  await page.route(url=>url.pathname===root+'/messages',route=>{
    history.push(second);return route.fulfill({json:{participant,can_send:true,items:rows,unread_count:0,next_offset:null}});
  });
  await login(page);
  const trigger=page.locator('.notification-bell-trigger');
  await expect(trigger).toHaveAccessibleName('通知，1 則未讀');
  await page.locator('.floating-messages').click();
  // React can defer the lazy panel's reveal while the clock is paused.
  const peerButton=page.getByRole('list',{name:'對話列表'}).getByRole('button',{name:/合成回條夥伴/});
  await expect.poll(async()=>{await page.clock.runFor(100);return peerButton.count();}).toBe(1);
  await peerButton.click();
  const older=page.locator(`[data-message-id="${rows[1].message_id}"]`);
  await expect(older).toContainText('已送出');
  const clock=chatPollClock(page,root+'/activity');
  // Align the first interval with selection even if the list mounted a fraction of a tick earlier.
  second=1;await clock.poll(()=>page.clock.fastForward(1000));
  const tick=async()=>{
    second++;
    const due=second%8===0;
    const reload=due?page.waitForResponse(response=>new URL(response.url()).pathname===root+'/messages'):null;
    await clock.tick(second===2||second===3||due||second%8===5);
    if(reload){
      expect(await (await reload).finished()).toBeNull();
      await expect(page.getByRole('button',{name:'重新讀取訊息',exact:true})).toHaveAttribute('aria-disabled','false');
    }
  };
  while(second<60)await tick();
  const positive=(times:number[])=>times.filter(time=>time>0);
  const deadlines=[8,16,24,32,40,48,56];
  expect(positive(history)).toEqual(deadlines);expect(positive(lists)).toEqual(deadlines);
  // Only the independent quiet-hours clock reads chat counters.
  await expect.poll(()=>positive(badges)).toEqual([30,60]);
  expect(legacy).toEqual([]);
  expect(positive(bell)).toEqual([]);expect(positive(reminders)).toEqual([]);
  rows[1].read_at='2026-10-09T12:01:01Z';notices=2;
  while(second<64)await tick();
  await expect(older).toContainText('對方已讀');
  await expect(trigger).toHaveAccessibleName('通知，2 則未讀');
  expect(positive(bell)).toEqual([64]);expect(positive(reminders)).toEqual([64]);
  expect(legacy).toEqual([]);expect(positive(badges)).toEqual([30,60,64]);
  expect(positive(history)).toEqual([...deadlines,64]);expect(positive(lists)).toEqual([...deadlines,64]);
  await clock.tick(true);
});

test('legacy loaded history is reread at microsecond precision before quiet refresh replaces it',async({page})=>{
  const peer='20000000-0000-4000-8000-000000000099',owner='20000000-0000-4000-8000-000000000001';
  const root=`/api/v1/me/conversations/${peer}`,participant={user_id:peer,display_name:'合成精度夥伴',avatar_url:null,last_seen_at:null,is_online:false};
  const message=(message_id:string,created_at:string)=>({message_id,sender_ref:peer,recipient_ref:owner,body:`合成精度訊息 ${message_id}`,created_at,read_at:'2026-10-05T00:00:00.000Z',retracted_at:null});
  const rows=[...Array.from({length:20},(_,index)=>message(`30000000-0000-4000-8000-${String(20-index).padStart(12,'0')}`,`2026-10-04T00:01:${String(19-index).padStart(2,'0')}.000000Z`)),
    message('00000000-0000-4000-8000-000000000001','2026-10-04T00:00:00.123999Z'),
    message('ffffffff-ffff-4fff-8fff-ffffffffffff','2026-10-04T00:00:00.123001Z')];
  // Simulate a producer cutover: old wire dates have already lost their microseconds.
  // Both affected rows are outside the latest page, so replacing that page alone cannot repair them.
  let precise=false;
  const project=(item:typeof rows[number])=>precise?item:{...item,created_at:new Date(item.created_at).toISOString()};
  await page.route(url=>url.pathname===root+'/messages',route=>{
    const query=new URL(route.request().url()).searchParams,offset=Number(query.get('offset')??0),limit=Number(query.get('limit')??20);
    return route.fulfill({json:{participant,can_send:true,items:rows.slice(offset,offset+limit).map(project),unread_count:0,next_offset:offset+limit<rows.length?offset+limit:null,retraction_count:'0'}});
  });
  await page.route(url=>url.pathname===root+'/activity',route=>route.fulfill({json:{last_message_id:rows[0].message_id,unread_count:0,can_send:true,last_outgoing:null,retraction_count:'0'}}));
  await page.route(url=>url.pathname==='/api/v1/me/conversations',route=>route.fulfill({json:{items:[{participant,can_send:true,last_message:project(rows[0]),unread_count:0}],unread_count:0,next_offset:null}}));
  await login(page);
  await page.locator('.floating-messages').click();
  const panel=page.locator('.floating-message-panel');
  await panel.getByRole('list',{name:'對話列表'}).getByRole('button',{name:new RegExp(participant.display_name)}).click();
  await panel.getByRole('button',{name:'載入較早訊息',exact:true}).click();
  const shown=panel.locator('[data-message-id]'),expected=rows.toReversed().map(item=>item.message_id);
  await expect.poll(()=>shown.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-message-id')).sort())).toEqual([...expected].sort());
  precise=true;
  await panel.getByRole('button',{name:'重新讀取訊息',exact:true}).click();
  await expect.poll(()=>shown.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-message-id')))).toEqual(expected);
});

for(const order of ['refresh-first','older-first'] as const)test(`precision refresh and older paging preserve every row and cursor (${order})`,async({page})=>{
  const peer='20000000-0000-4000-8000-000000000099',owner='20000000-0000-4000-8000-000000000001';
  const root=`/api/v1/me/conversations/${peer}`,participant={user_id:peer,display_name:'合成分頁精度夥伴',avatar_url:null,last_seen_at:null,is_online:false};
  const rows=Array.from({length:60},(_,index)=>({message_id:`30000000-0000-4000-8000-${String(60-index).padStart(12,'0')}`,sender_ref:peer,recipient_ref:owner,body:`合成分頁訊息 ${index}`,
    created_at:new Date(Date.UTC(2026,9,4,0,1,59-index)).toISOString().replace('.000Z','.000000Z'),read_at:'2026-10-05T00:00:00.000Z',retracted_at:null}));
  Object.assign(rows[20],{message_id:'00000000-0000-4000-8000-000000000001',created_at:'2026-10-04T00:01:39.123999Z'});
  Object.assign(rows[21],{message_id:'ffffffff-ffff-4fff-8fff-ffffffffffff',created_at:'2026-10-04T00:01:39.123001Z'});
  let precise=false,refreshHeld=false,olderHeld=false,activeRoutes=0;
  let releaseRefresh!:()=>void,releaseOlder!:()=>void;
  const refreshGate=new Promise<void>(resolve=>{releaseRefresh=resolve;}),olderGate=new Promise<void>(resolve=>{releaseOlder=resolve;});
  const reads:{offset:number;precise:boolean}[]=[];
  const project=(item:typeof rows[number])=>precise?item:{...item,created_at:new Date(item.created_at).toISOString()};
  await page.route(url=>url.pathname===root+'/messages',async route=>{
    const query=new URL(route.request().url()).searchParams,offset=Number(query.get('offset')??0),limit=Number(query.get('limit')??20);
    const items=rows.slice(offset,offset+limit).map(project),wasPrecise=precise;reads.push({offset,precise:wasPrecise});activeRoutes++;
    try{
      if(offset===40&&!wasPrecise&&order==='older-first'){olderHeld=true;await olderGate;}
      if(offset===20&&wasPrecise){refreshHeld=true;await refreshGate;}
      await route.fulfill({json:{participant,can_send:true,items,unread_count:0,next_offset:offset+limit<rows.length?offset+limit:null,retraction_count:'0'}});
    }finally{activeRoutes--;}
  });
  await page.route(url=>url.pathname===root+'/activity',route=>route.fulfill({json:{last_message_id:rows[0].message_id,unread_count:0,can_send:true,last_outgoing:null,retraction_count:'0'}}));
  await page.route(url=>url.pathname==='/api/v1/me/conversations',route=>route.fulfill({json:{items:[{participant,can_send:true,last_message:project(rows[0]),unread_count:0}],unread_count:0,next_offset:null}}));
  try{
    await login(page);await page.locator('.floating-messages').click();const panel=page.locator('.floating-message-panel');await panel.getByRole('list',{name:'對話列表'}).getByRole('button',{name:new RegExp(participant.display_name)}).click();
    const older=panel.getByRole('button',{name:'載入較早訊息',exact:true}),reload=panel.getByRole('button',{name:'重新讀取訊息',exact:true}),shown=panel.locator('[data-message-id]');
    await older.click();await expect(shown).toHaveCount(40);const draft=panel.locator('textarea');await draft.fill('分頁與精度刷新都保留這份草稿');
    if(order==='older-first'){
      await older.click();await expect.poll(()=>olderHeld).toBe(true);precise=true;await reload.click();
      expect(reads.filter(read=>read.precise)).toHaveLength(0);await expect(shown).toHaveCount(40);
      releaseOlder();
    }else{precise=true;await reload.click();}
    await expect.poll(()=>refreshHeld).toBe(true);
    await expect(reload).toHaveAttribute('aria-disabled','true');
    if(order==='refresh-first'){
      await expect(older).toBeEnabled();await older.click();
      await expect(panel.getByRole('button',{name:'正在讀取…',exact:true})).toBeDisabled();
      expect(reads.some(read=>read.offset===40)).toBe(false);await expect(shown).toHaveCount(40);
    }else await expect(shown).toHaveCount(60);
    releaseRefresh();await expect(reload).toHaveAttribute('aria-disabled','false');
    await expect.poll(()=>shown.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-message-id')))).toEqual(rows.toReversed().map(row=>row.message_id));
    await expect(older).toHaveCount(0);await expect(draft).toHaveValue('分頁與精度刷新都保留這份草稿');
    expect(reads).toContainEqual({offset:40,precise:true});
    if(order==='refresh-first')expect(reads.filter(read=>read.offset===40)).toEqual([{offset:40,precise:true}]);
  }finally{releaseOlder();releaseRefresh();await expect.poll(()=>activeRoutes).toBe(0);}
});


test('launcher placement validates persisted values and clamps drag geometry to safe visual bounds',()=>{
  for(const raw of [null,'broken','null','[]','{}','{"side":"top","vertical":0.5}','{"side":"left","vertical":-1}','{"side":"left","vertical":2}','{"side":"right","vertical":"0.5"}','{"side":"right","vertical":1e999}'])expect(parseLauncherPlacement(raw)).toEqual(DEFAULT_LAUNCHER_PLACEMENT);
  expect(parseLauncherPlacement('{"side":"left","vertical":0.25,"account":"ignored"}')).toEqual({side:'left',vertical:0.25});
  const bounds=launcherBounds({left:10,top:36,width:390,height:480},60,{left:12,right:20,top:30,bottom:24},20);
  expect(bounds).toEqual({left:30,right:312,top:94,bottom:416});
  expect(launcherPoint({side:'right',vertical:1},bounds)).toEqual({x:312,y:416});
  expect(snapLauncher(-100,-100,bounds)).toEqual({side:'left',vertical:0});
  expect(snapLauncher(999,999,bounds)).toEqual({side:'right',vertical:1});
  const start={x:312,y:416,pointerX:348,pointerY:452};
  expect(launcherDragStarted(start,{x:351,y:455})).toBe(false);
  expect(launcherDragStarted(start,{x:354,y:452})).toBe(true);
  expect(launcherDragPoint(start,{x:-100,y:999},bounds)).toEqual({x:30,y:416});
  expect(snapLauncher(0,0,{left:16,right:16,top:16,bottom:16})).toEqual({side:'left',vertical:1});
  expect(launcherBounds({left:5,top:10,width:80,height:60},60,{left:30,right:30,top:40,bottom:40},50)).toEqual({left:25,right:25,top:10,bottom:10});
  expect(launcherBounds({left:5,top:10,width:30,height:30},60,{left:0,right:0,top:0,bottom:0})).toEqual({left:5,right:5,top:10,bottom:10});
});

for(const viewport of [{width:390,height:844},{width:1440,height:900}])test(`launcher first frame, snap and saved first frame at ${viewport.width}×${viewport.height}`,async({page})=>{
  await page.setViewportSize(viewport);
  await page.addInitScript(()=>{
    // Register before the first layout containing the button, including on reload.
    const mount=new MutationObserver(()=>{
      const node=document.querySelector<HTMLButtonElement>('.floating-messages');if(!node)return;
      mount.disconnect();
      const first=new IntersectionObserver(([entry])=>{
        const {x,y,width,height}=entry.boundingClientRect;
        node.dataset.firstBox=JSON.stringify({x,y,width,height});
        first.disconnect();
      });
      first.observe(node);
    });
    mount.observe(document,{childList:true,subtree:true});
  });
  await login(page);
  const bubble=page.locator('.floating-messages');
  const initial={x:viewport.width-76,y:viewport.height-76,width:60,height:60};
  const snapped={x:16,y:230,width:60,height:60};
  await expect(bubble).toHaveAttribute('data-first-box',JSON.stringify(initial));
  expect(await bubble.boundingBox()).toEqual(initial);
  const placed=()=>bubble.evaluate(node=>{const {left,top}=getComputedStyle(node);return {left,top,inline:node.style.top!==''};});
  expect(await placed()).toEqual({left:`${initial.x}px`,top:`${initial.y}px`,inline:false});
  await page.mouse.move(initial.x+30,initial.y+30);await page.mouse.down();
  // The press measures the bounds in script; the CSS default must be the same point. Compare the
  // computed position: the pressed button's 1px translate (RequestFeedback.css) moves its box.
  expect(await placed()).toEqual({left:`${initial.x}px`,top:`${initial.y}px`,inline:true});
  await page.mouse.move(110,260,{steps:8});await page.mouse.up();
  await expect(page.locator('.floating-message-panel')).toBeHidden();
  await expect.poll(()=>bubble.boundingBox()).toEqual(snapped);
  await page.reload();
  await expect(bubble).toHaveAttribute('data-first-box',JSON.stringify(snapped));
  expect(await bubble.boundingBox()).toEqual(snapped);
});

test('full-size launcher snaps after dragging, cancels without opening and retains accessible keyboard placement after reload',async({page})=>{
  await page.setViewportSize({width:390,height:844});await login(page);
  const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  await expect(bubble).toHaveAccessibleName(/開啟聊天室/);await expect(bubble.locator('.floating-messages-label')).toBeVisible();
  const initial=(await bubble.boundingBox())!;expect(initial.width).toBe(60);expect(initial.height).toBe(60);
  await page.mouse.move(initial.x+30,initial.y+30);await page.mouse.down();await page.mouse.move(30,260,{steps:10});await page.mouse.up();
  await expect(panel).toBeHidden();await expect.poll(async()=>Math.round((await bubble.boundingBox())!.x)).toBe(16);
  const moved=(await bubble.boundingBox())!;expect(moved.y).toBeLessThan(initial.y);
  await page.reload();await expect.poll(async()=>Math.round((await bubble.boundingBox())!.y)).toBe(Math.round(moved.y));
  const restored=(await bubble.boundingBox())!;
  await page.mouse.move(restored.x+30,restored.y+30);await page.mouse.down();await page.mouse.move(350,180,{steps:5});
  await bubble.dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse',isPrimary:true});await page.mouse.up();
  await expect(panel).toBeHidden();await expect.poll(async()=>Math.round((await bubble.boundingBox())!.x)).toBe(16);
  await bubble.click();await expect(panel).toBeVisible();
  const position=panel.getByRole('button',{name:'入口位置',exact:true});await position.focus();await position.press('Enter');
  await panel.getByLabel('訊息入口側邊').selectOption('right');
  const vertical=panel.getByRole('slider',{name:'訊息入口高度'});await vertical.focus();await vertical.press('Home');await expect(vertical).toHaveValue('0');
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(bubble).toBeFocused();
  expect((await bubble.boundingBox())!.x).toBe(314);expect((await bubble.boundingBox())!.y).toBe(12);
  await bubble.press('Enter');await expect(panel).toBeVisible();
  await panel.getByRole('button',{name:'重設入口位置',exact:true}).click();
  await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!),LAUNCHER_PLACEMENT_KEY)).toEqual(DEFAULT_LAUNCHER_PLACEMENT);
  expect(Math.round((await bubble.boundingBox())!.y)).toBe(768);
});

test('launcher stays in simulated keyboard and safe-area bounds and remains usable when its storage is blocked',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(key=>{
    const viewport=Object.assign(new EventTarget(),{width:innerWidth,height:innerHeight,offsetLeft:0,offsetTop:0,scale:1});
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
    const get=Storage.prototype.getItem,set=Storage.prototype.setItem;
    Storage.prototype.getItem=function(name){if(name===key)throw new DOMException('Blocked','SecurityError');return get.call(this,name);};
    Storage.prototype.setItem=function(name,value){if(name===key)throw new DOMException('Blocked','SecurityError');return set.call(this,name,value);};
  },LAUNCHER_PLACEMENT_KEY);
  await login(page);const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  await page.evaluate(()=>{
    for(const [side,value] of Object.entries({top:30,bottom:24,left:12,right:20}))document.documentElement.style.setProperty(`--app-safe-${side}`,`${value}px`);
    Object.assign(window.visualViewport!,{height:320,offsetTop:36});window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async()=>Math.round((await bubble.boundingBox())!.y)).toBe(256);
  const start=(await bubble.boundingBox())!;await page.mouse.move(start.x+30,start.y+30);await page.mouse.down();await page.mouse.move(0,0,{steps:8});await page.mouse.up();
  await expect(panel).toBeHidden();const moved=(await bubble.boundingBox())!;expect(moved.x).toBe(20);expect(moved.y).toBe(74);
  await bubble.click();await expect(panel).toBeVisible();await panel.getByRole('button',{name:'入口位置',exact:true}).click();
  await panel.getByRole('button',{name:'重設入口位置',exact:true}).click();await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(bubble).toBeVisible();
  await page.setViewportSize({width:844,height:390});
  await page.evaluate(()=>{Object.assign(window.visualViewport!,{width:844,height:390,offsetTop:0});window.visualViewport!.dispatchEvent(new Event('resize'));});
  await expect.poll(async()=>(await bubble.boundingBox())!.width).toBe(60);
  const landscape=(await bubble.boundingBox())!;expect(landscape.width).toBe(60);expect(landscape.x+landscape.width).toBeLessThanOrEqual(824);expect(landscape.y+landscape.height).toBeLessThanOrEqual(366);
});


test('desktop dragged launcher stays hidden while the panel is open and restores its saved position on close',async({page})=>{
  await page.setViewportSize({width:1440,height:900});await login(page);
  const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  await bubble.click();const originalPanel=(await panel.boundingBox())!;await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();
  const initial=(await bubble.boundingBox())!;
  await page.mouse.move(initial.x+30,initial.y+30);await page.mouse.down();
  await page.mouse.move(1400,originalPanel.y+30,{steps:10});await page.mouse.up();
  const saved=(await bubble.boundingBox())!,preference=await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY);
  expect(saved.y).toBeLessThan(originalPanel.y+originalPanel.height);expect(saved.y+saved.height).toBeGreaterThan(originalPanel.y);
  await bubble.click();await expect(panel).toBeVisible();
  await expect(bubble).toBeHidden();
  await panel.locator('.chat-list-toolbar').getByRole('button',{name:'開始新對話',exact:true}).click();
  const close=panel.getByRole('button',{name:'收合聊天室',exact:true}),search=panel.getByLabel('搜尋會員',{exact:true});
  for(const control of [close,search])expect(await control.evaluate(node=>{
    const box=node.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);return hit===node||node.contains(hit);
  })).toBe(true);
  await search.fill('可操作搜尋');await expect(search).toHaveValue('可操作搜尋');
  await close.click();await expect(panel).toBeHidden();await expect(bubble).toBeFocused();
  expect(await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY)).toBe(preference);
  expect((await bubble.boundingBox())!.y).toBe(saved.y);
  await bubble.click();await panel.getByRole('button',{name:'收合聊天室',exact:true}).click();await expect(panel).toBeHidden();expect((await bubble.boundingBox())!.y).toBe(saved.y);
  for(const viewport of [{width:1440,height:360},{width:780,height:400}]){
    await page.setViewportSize(viewport);
    // This online desktop fixture has a 60px launcher and zero safe-area insets.
    const expectedY=launcherPoint(parseLauncherPlacement(preference),launcherBounds({left:0,top:0,...viewport},60,{left:0,right:0,top:0,bottom:0})).y;
    // Wait for resize handling before the baseline; Chromium quantizes layout to 1/64px.
    await expect.poll(async()=>Math.abs((await bubble.boundingBox())!.y-expectedY)).toBeLessThan(1/64);
    const before=(await bubble.boundingBox())!;
    await bubble.focus();await bubble.press('Enter');await expect(panel).toBeVisible();
    await expect(bubble).toBeHidden();
    expect(await close.evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
    await close.focus();await close.press('Enter');await expect(bubble).toBeFocused();
    expect((await bubble.boundingBox())!.y).toBe(before.y);
    expect(await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY)).toBe(preference);
  }
});

test('desktop layout with a reduced visual viewport hides launcher and keeps panel close operable',async({page})=>{
  await page.setViewportSize({width:1024,height:768});
  await page.addInitScript(()=>{
    const viewport=Object.assign(new EventTarget(),{width:innerWidth,height:innerHeight,offsetLeft:0,offsetTop:0,scale:1});
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
  });
  await login(page);const bubble=page.locator('.floating-messages'),panel=page.locator('.floating-message-panel');
  const initial=(await bubble.boundingBox())!;
  await page.mouse.move(initial.x+30,initial.y+30);await page.mouse.down();await page.mouse.move(980,280,{steps:10});await page.mouse.up();
  const preference=await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY);
  await page.evaluate(()=>{Object.assign(window.visualViewport!,{width:1024,height:400,offsetTop:0});window.visualViewport!.dispatchEvent(new Event('resize'));});
  await expect.poll(async()=>(await bubble.boundingBox())!.y).toBeLessThan(340);
  const before=(await bubble.boundingBox())!;await bubble.click();await expect(panel).toBeVisible();await expect(bubble).toBeHidden();
  expect(await page.evaluate(()=>({layoutWidth:innerWidth,layoutHeight:innerHeight,visualHeight:visualViewport!.height}))).toEqual({layoutWidth:1024,layoutHeight:768,visualHeight:400});
  const close=panel.getByRole('button',{name:'收合聊天室',exact:true});
  expect(await close.evaluate(node=>{const r=node.getBoundingClientRect();return r.y>=0&&r.bottom<=visualViewport!.height&&node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
  await close.click();await expect(bubble).toBeFocused();expect((await bubble.boundingBox())!.y).toBe(before.y);
  expect(await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY)).toBe(preference);
  await bubble.press('Enter');await expect(bubble).toBeHidden();await page.keyboard.press('Escape');await expect(panel).toBeHidden();await expect(bubble).toBeFocused();
  expect(await page.evaluate(key=>localStorage.getItem(key),LAUNCHER_PLACEMENT_KEY)).toBe(preference);
});
