import {openSettingsPanel} from './settings-menu-helpers.js';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import sharp from 'sharp';
import {test,expect,type Page,type Locator,type APIRequestContext} from './member-feature-fixture.js';
import {navigate} from './navigation.js';

const COMMUNITY='10000000-0000-4000-8000-000000000001';
type Account={id:string;email:string};

async function account(db:Pool,label:string):Promise<Account>{
  const id=randomUUID(),email=`outcomes-${id}@local.test`;
  await db.query(`INSERT INTO users(user_id,community_id,email,display_name,password_hash,profession_membership_ref,onboarding_required)
    SELECT $1,community_id,$2,$3,password_hash,$4,false FROM users WHERE email='maker@local.test'`,[id,email,label,randomUUID()]);
  return {id,email};
}
async function login(page:Page,user:Account){
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill(user.email);
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.locator('.shell')).toBeVisible();
}
async function event(db:Pool,author:Account){
  const id=randomUUID();
  await db.query(`INSERT INTO community_events(event_id,community_id,organizer_ref,title,description,starts_at,ends_at,mode,location,state,visibility,event_kind)
    VALUES($1,$2,$3,$4,'作者整理活動回顧',now()-interval '2 days',now()-interval '1 day','online','隔離線上活動','published','open','other')`,[id,COMMUNITY,author.id,`精華驗收 ${id}`]);
  return id;
}
async function openEvent(page:Page,id:string){
  await page.goto(`/#highlights/${id}`);
  const section=page.getByRole('region',{name:'活動精華與成果'});
  await expect(section).toBeVisible();
  await section.getByText('整理自己的精華、媒體與成果來源',{exact:true}).click();
  return section;
}
async function saveRecap(section:Locator,title:string,source?:string){
  await section.getByLabel('精華標題').fill(title);
  await section.getByLabel('活動摘要').fill('這是作者明確撰寫的活動摘要，不是出席或官方驗收。');
  await section.getByLabel('發布範圍').selectOption('public');
  if(source)await section.getByLabel(new RegExp(`小隊成果 · ${source}`)).check();
  await section.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
  await expect(section.getByRole('status')).toContainText('摘要草稿已儲存');
  await expect(section.getByRole('button',{name:'發布已儲存精華與綁定媒體'})).toBeDisabled();
}
async function publishRecap(section:Locator){
  await section.getByLabel('我有權向所選範圍發布摘要、連結與綁定媒體，已保留真實作者及來源，並取得涉及人物所需同意。').check();
  await section.getByRole('button',{name:'發布已儲存精華與綁定媒體'}).click();
  await expect(section.getByRole('status')).toHaveText('活動精華已依所選範圍發布。');
}
async function addPhoto(page:Page,title:string){
  await page.getByText('補上照片或影片連結',{exact:true}).click();
  await page.getByRole('group',{name:'要補上的內容'}).getByRole('button',{name:'照片',exact:true}).click();
  await page.getByLabel('照片',{exact:true}).setInputFiles({name:'authored.jpg',mimeType:'image/jpeg',buffer:await sharp({create:{width:80,height:40,channels:3,background:'#2255aa'}}).jpeg().toBuffer()});
  await page.getByLabel('標題（選填）').fill(title);
  await page.getByRole('button',{name:'送出',exact:true}).click();
  await expect(page.locator('.hl-photos img')).toHaveCount(1);
  await expect(page.locator('.hl-photos img')).toHaveAttribute('alt',new RegExp(title));
  await expect.poll(()=>page.locator('.hl-photos img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
}
async function boundPhoto(db:Pool,eventId:string){
  const rows=(await db.query(`SELECT h.media_id,b.outcome_id FROM community_event_highlights h JOIN community_event_outcome_media b USING(media_id)
    WHERE h.event_id=$1 AND h.kind='photo'`,[eventId])).rows;
  expect(rows).toHaveLength(1);
  return rows[0] as {media_id:string;outcome_id:string};
}
async function mediaStatus(api:APIRequestContext,id:string,status:number,publicRoute=false){
  for(const variant of ['image','thumb']){
    const response=await api.get(`/api/v1/${publicRoute?'public/':''}event-highlights/media/${id}/${variant}`);
    expect(response.status(),`${publicRoute?'anonymous':'member'} ${variant}`).toBe(status);
  }
}
async function publicItems(api:APIRequestContext,eventId:string){
  const response=await api.get(`/api/v1/public/event-highlights/${eventId}/outcomes`);
  expect(response.status()).toBe(200);
  return (await response.json()).items as {outcome_id:string;title:string}[];
}
async function tabTo(page:Page,target:Locator){
  // Traverse real sequential focus, including the optional source checkboxes.
  // A removed tab stop or focus trap must fail instead of being bypassed.
  for(let step=0;step<120;step++){
    await page.keyboard.press('Tab');
    if(await target.evaluate(el=>el===document.activeElement))return;
  }
  await expect(target).toBeFocused();
}

// Every case creates unique rows in the runner-owned schema. Immutable media
// bindings intentionally cannot be deleted; the server drops this whole schema.
test.describe('outcome flags off',()=>{
  test.use({memberFeatures:{}});
  test('new routes return 404 before authentication',async({request,baseURL})=>{
    const id=randomUUID();
    for(const path of [`squads/${id}/outcomes`,`squad-outcomes/${id}`,`event-highlights/${id}/outcomes`,`event-highlights/${id}/outcomes/own`,`event-highlights/${id}/outcome-references`,`event-outcomes/${id}`,`event-outcome-backlinks/squad_outcome/${id}`,`public/squad-outcomes/${id}`,`public/event-highlights/${id}/outcomes`,`public/event-outcomes/${id}`]){
      expect((await request.get(`/api/v1/${path}`)).status(),path).toBe(404);
    }
    expect((await request.post(`/api/v1/event-highlights/${id}/outcomes`,{data:{},headers:{Origin:baseURL!}})).status()).toBe(404);
    expect((await request.post(`/api/v1/squads/${id}/outcomes`,{data:{},headers:{Origin:baseURL!}})).status()).toBe(404);
  });
});

test.describe('isolated authored outcomes',()=>{
  test.use({memberFeatures:{squadOutcomesEnabled:true,eventOutcomesEnabled:true}});
  test.setTimeout(180000);

  test('published recap is readable while unopened editor requests are deferred',async({page,e2eAuthPool})=>{
    await page.setViewportSize({width:390,height:844});
    const author=await account(e2eAuthPool,'精華獨立讀取作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    const initial=await openEvent(page,eventId),title=`已發布精華 ${randomUUID()}`,draft=`本人私人草稿 ${randomUUID()}`;
    await saveRecap(initial,title);await publishRecap(initial);
    await initial.getByRole('button',{name:'建立另一份',exact:true}).click();
    await saveRecap(initial,draft);
    await page.goto('/#home');
    let editorReads=0,publishedReads=0,editorBytes=0,publishedBytes=0,release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const base=`/api/v1/event-highlights/${eventId}`;
    await page.route(url=>url.pathname===base+'/outcomes/own'||url.pathname===base+'/outcome-references',async route=>{
      editorReads++;const response=await route.fetch();editorBytes+=(await response.body()).length;await gate;await route.fulfill({response});
    });
    await page.route(url=>url.pathname===base+'/outcomes',async route=>{
      const response=await route.fetch();publishedBytes+=(await response.body()).length;await route.fulfill({response});publishedReads++;
    });
    try{
      await page.goto(`/#highlights/${eventId}`);
      const section=page.getByRole('region',{name:'活動精華與成果'});
      await expect.poll(()=>publishedReads).toBe(1);
      await expect(section.getByRole('heading',{name:title,exact:true})).toBeVisible({timeout:4000});
      expect(editorReads).toBe(0);
      await expect(section.getByText(draft,{exact:false})).toHaveCount(0);
      await section.getByText('整理自己的精華、媒體與成果來源',{exact:true}).click();
      await expect.poll(()=>editorReads).toBe(2);
      await expect(section.getByRole('heading',{name:title,exact:true})).toBeVisible();
      await expect(section.getByRole('button',{name:'儲存私人草稿',exact:true})).toBeDisabled();
      release();
      await expect(section.getByText(draft+' · 私人草稿',{exact:true})).toBeVisible();
      await expect(section.getByRole('button',{name:'儲存私人草稿',exact:true})).toBeEnabled();
      expect(publishedReads).toBe(1);
      console.log(`recap read-only: ${publishedReads} request / ${publishedBytes} decoded bytes; editor disclosure: ${editorReads} requests / ${editorBytes} decoded bytes`);
    }finally{release();}
  });

  test('an editor refresh invalidates both reads until retry and keeps the author’s draft and consent',async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'重讀來源作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    const section=await openEvent(page,eventId),title=`私人精華 ${randomUUID()}`;
    const books=section.getByRole('checkbox',{name:/技能書 · /});
    await books.first().check();
    await saveRecap(section,title);
    const consent=section.getByLabel(/我有權向所選範圍發布摘要/);
    const publish=section.getByRole('button',{name:'發布已儲存精華與綁定媒體'});
    const save=section.getByRole('button',{name:'儲存私人草稿',exact:true});
    const history=section.getByRole('button',{name:'選取這份精華',exact:true});
    const refresh=section.getByRole('button',{name:'重新載入精華與來源',exact:true});
    await consent.check();
    await expect(publish).toBeEnabled();
    await expect(history).toBeVisible();
    await expect(books.first()).toBeChecked();
    let release!:()=>void,reads=0,writes=0;
    const held=new Promise<void>(resolve=>{release=resolve;});
    page.on('request',request=>{
      if(request.method()==='POST'&&request.url().includes('/event-outcomes/'))writes++;
    });
    await page.route(`**/api/v1/event-highlights/${eventId}/outcomes/own`,async route=>{
      if(++reads>1)return route.continue();
      await held;
      await route.fulfill({status:503,json:{error:'歷史暫時失敗'}});
    });
    async function expectUnavailable(){
      await expect(history).toHaveCount(0);
      await expect(books).toHaveCount(0);
      await expect(section.getByText(/原來源目前不可閱讀/)).toHaveCount(0);
      await expect(save).toBeDisabled();
      await expect(publish).toBeDisabled();
      await expect(consent).toBeDisabled();
      await expect(consent).toBeChecked();
      await expect(section.getByLabel('精華標題')).toHaveValue(title);
    }
    try{
      await refresh.click();
      await expect.poll(()=>reads).toBe(1);
      await expectUnavailable();
    }finally{release();}
    await expect(section.getByRole('alert')).toContainText('503');
    await expectUnavailable();
    await refresh.click();
    await expect(history).toBeVisible();
    await expect(books.first()).toBeChecked();
    await expect(consent).toBeChecked();
    await expect(publish).toBeEnabled();
    await expect(save).toBeEnabled();
    await expect(section.getByRole('alert')).toHaveCount(0);
    expect(reads).toBe(2);expect(writes).toBe(0);
  });

  test('confirmed withdrawal removes bound media even when the private reference refresh fails',async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'撤下刷新作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    const section=await openEvent(page,eventId),title=`撤下精華 ${randomUUID()}`;
    await saveRecap(section,title);
    await addPhoto(page,'撤下後應消失的照片');
    await publishRecap(section);
    const withdraw=section.getByRole('button',{name:'撤下這份精華',exact:true});
    const photos=page.locator('.hl-photos img');
    await expect(withdraw).toBeEnabled();
    await expect(photos).toHaveCount(1);
    let withdrawals=0;
    page.on('request',request=>{
      if(request.method()==='POST'&&request.url().endsWith('/withdraw'))withdrawals++;
    });
    await page.route(`**/api/v1/event-highlights/${eventId}/outcome-references`,route=>
      route.fulfill({status:503,json:{error:'來源暫時失敗'}}),{times:1});
    await withdraw.click();
    await expect(section.getByRole('status')).toContainText('精華已撤下');
    await expect(section.getByRole('alert')).toContainText('503');
    await expect(section.getByRole('heading',{name:title,exact:true})).toHaveCount(0);
    await expect(photos).toHaveCount(0);
    await expect(withdraw).toHaveCount(0);
    await expect(section.getByRole('button',{name:'儲存私人草稿',exact:true})).toBeDisabled();
    await section.getByRole('button',{name:'重新載入精華與來源',exact:true}).click();
    await expect(section.getByText(`${title} · 已撤下`,{exact:true})).toBeVisible();
    await expect(section.getByRole('alert')).toHaveCount(0);
    await expect(photos).toHaveCount(0);
    expect(withdrawals).toBe(1);
  });

  test('first editor failure does not hide published recap, pretend sources are unavailable or discard new text',async({page,e2eAuthPool})=>{
    await page.setViewportSize({width:390,height:844});
    const author=await account(e2eAuthPool,'精華來源重試作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    const initial=await openEvent(page,eventId),title=`可閱讀精華 ${randomUUID()}`;
    await saveRecap(initial,title);await publishRecap(initial);await page.goto('/#home');
    const base=`/api/v1/event-highlights/${eventId}`;
    let failing=true,referenceReads=0;
    await page.route(url=>url.pathname===base+'/outcome-references',async route=>{
      referenceReads++;
      if(failing)await route.fulfill({status:503,json:{error:'暫時失敗'}});
      else await route.continue();
    });
    await page.goto(`/#highlights/${eventId}`);
    const section=page.getByRole('region',{name:'活動精華與成果'});
    await expect(section.getByRole('heading',{name:title,exact:true})).toBeVisible();
    expect(referenceReads).toBe(0);
    await section.getByText('整理自己的精華、媒體與成果來源',{exact:true}).click();
    await expect(section.getByRole('alert')).toContainText('503');
    await expect(section.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await expect(section.getByText('原來源目前不可閱讀；取消勾選以移除',{exact:true})).toHaveCount(0);
    await section.getByLabel('精華標題').fill('重試期間的標題');
    await section.getByLabel('活動摘要').fill('未儲存的摘要要保留');
    const save=section.getByRole('button',{name:'儲存私人草稿',exact:true});
    await expect(save).toBeDisabled();
    failing=false;await section.getByRole('button',{name:'重新載入精華與來源',exact:true}).click();
    await expect(save).toBeEnabled();
    await expect(section.getByRole('alert')).toHaveCount(0);
    await expect(section.getByLabel('精華標題')).toHaveValue('重試期間的標題');
    await expect(section.getByLabel('活動摘要')).toHaveValue('未儲存的摘要要保留');
    const disclosure=section.getByText('整理自己的精華、媒體與成果來源',{exact:true});
    await disclosure.click();await disclosure.click();
    await expect(section.getByLabel('精華標題')).toHaveValue('重試期間的標題');
    expect(referenceReads).toBe(2);
  });

  test('late editor history from the previous event cannot enter the current editor',async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'編輯資料範圍作者'),first=await event(e2eAuthPool,author),second=await event(e2eAuthPool,author);
    await login(page,author);
    const original=await openEvent(page,first),title=`前一場私人草稿 ${randomUUID()}`;
    await saveRecap(original,title);
    await page.goto('/#home');
    let release!:()=>void,started!:()=>void,completed=false;
    const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{started=resolve;});
    await page.route(url=>url.pathname===`/api/v1/event-highlights/${first}/outcomes/own`,async route=>{
      const response=await route.fetch();started();await gate;
      try{await route.fulfill({response});}catch{/* The old route may already be aborted. */}finally{completed=true;}
    });
    try{
      await openEvent(page,first);await entered;
      const next=await openEvent(page,second);
      await expect(next.getByRole('button',{name:'儲存私人草稿',exact:true})).toBeEnabled();
      await next.getByLabel('精華標題').fill('第二場私人未儲存標題');
      release();await expect.poll(()=>completed).toBe(true);
      await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      await expect(next.getByText(title,{exact:false})).toHaveCount(0);
      await expect(next.getByLabel('精華標題')).toHaveValue('第二場私人未儲存標題');
      await expect(next.getByRole('alert')).toHaveCount(0);
    }finally{release();}
  });

  test('successful read retry clears only its alert and preserves an unsaved recap',async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'讀取復原作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    const section=await openEvent(page,eventId),published=`可閱讀精華 ${randomUUID()}`;
    await saveRecap(section,published);await publishRecap(section);
    await section.getByRole('button',{name:'建立另一份',exact:true}).click();
    await section.getByLabel('精華標題').fill('尚未儲存的標題');
    await section.getByLabel('活動摘要').fill('重新載入列表不可取代我的輸入');
    await section.getByLabel('發布範圍').selectOption('guild');
    const path=`**/api/v1/event-highlights/${eventId}/outcomes`;
    let failing=true,reads=0,release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    await page.route(path,async route=>{
      if(route.request().method()!=='GET'){await route.continue();return;}
      reads++;
      if(failing){await route.fulfill({status:503,json:{error:'讀取暫時失敗'}});return;}
      await gate;await route.continue();
    });
    const retry=section.getByRole('button',{name:'重新載入精華與來源',exact:true});
    for(let attempt=1;attempt<=2;attempt++){
      await retry.click();await expect(section.getByRole('alert')).toHaveText('服務暫時無法回應（503）。請稍後重試。');
      await expect(retry).toBeEnabled();expect(reads).toBe(attempt);
    }
    failing=false;
    try{
      await retry.click();await expect.poll(()=>reads).toBe(3);
      await expect(section.getByRole('button',{name:'正在載入精華與來源…',exact:true})).toBeDisabled();
      await expect(section.getByRole('alert')).toHaveText('服務暫時無法回應（503）。請稍後重試。');
    }finally{release();}
    await expect(retry).toBeEnabled();await expect(section.getByRole('alert')).toHaveCount(0);
    await expect(section.getByRole('heading',{name:published,exact:true})).toBeVisible();
    await expect(section.getByLabel('精華標題')).toHaveValue('尚未儲存的標題');
    await expect(section.getByLabel('活動摘要')).toHaveValue('重新載入列表不可取代我的輸入');
    await expect(section.getByLabel('發布範圍')).toHaveValue('guild');
    expect(reads).toBe(3);
  });

  test('a delayed previous-event read cannot replace the current event after navigation',async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'延遲讀取作者'),first=await event(e2eAuthPool,author),second=await event(e2eAuthPool,author);
    await login(page,author);const original=await openEvent(page,first),title=`前一場精華 ${randomUUID()}`;
    await saveRecap(original,title);await publishRecap(original);
    await page.goto('/#home');
    let release!:()=>void,started!:()=>void,fulfilled!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{started=resolve;}),done=new Promise<void>(resolve=>{fulfilled=resolve;});
    const path=`/api/v1/event-highlights/${first}/outcomes`;
    await page.route(`**${path}`,async route=>{
      const response=await route.fetch();started();await gate;
      try{await route.fulfill({response});}finally{fulfilled();}
    });
    await page.goto(`/#highlights/${first}`);await entered;
    const secondSection=await openEvent(page,second);
    await expect(secondSection.getByRole('button',{name:'重新載入精華與來源',exact:true})).toBeEnabled();
    await secondSection.getByLabel('精華標題').fill('第二場未儲存標題');
    const settled=page.waitForEvent('requestfinished',{predicate:request=>new URL(request.url()).pathname===path});
    release();await done;await settled;
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(secondSection.getByRole('heading',{name:title,exact:true})).toHaveCount(0);
    await expect(secondSection.getByLabel('精華標題')).toHaveValue('第二場未儲存標題');
    await expect(secondSection.getByRole('alert')).toHaveCount(0);
    await expect(secondSection.getByRole('button',{name:'重新載入精華與來源',exact:true})).toBeEnabled();
  });

  for(const status of [503,412])test(`read recovery preserves a ${status} publish warning and consent without replay`,async({page,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'寫入警示作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);const section=await openEvent(page,eventId);
    await saveRecap(section,`保留草稿 ${randomUUID()}`);
    const consent=section.getByLabel('我有權向所選範圍發布摘要、連結與綁定媒體，已保留真實作者及來源，並取得涉及人物所需同意。');
    await consent.check();let writes=0;
    const warning=status===503?'服務暫時無法回應（503）。尚未確認結果，請稍後重試。':'請求未完成（412），請稍後重試。';
    await page.route('**/api/v1/event-outcomes/*/publish',async route=>{
      writes++;await route.fulfill({status,json:{error:`發布回覆 ${status}`}});
    });
    await section.getByRole('button',{name:'發布已儲存精華與綁定媒體'}).click();
    await expect(section.getByRole('alert')).toHaveText(warning);
    await expect(consent).toBeChecked();
    await section.getByRole('button',{name:'重新載入精華與來源',exact:true}).click();
    await expect(section.getByRole('button',{name:'重新載入精華與來源',exact:true})).toBeEnabled();
    await expect(consent).toBeChecked();
    await expect(section.getByRole('alert')).toHaveText(warning);
    await section.getByLabel('活動摘要').fill('寫入警示之後的未儲存內容');
    const path=`**/api/v1/event-highlights/${eventId}/outcomes`;
    await page.route(path,route=>route.fulfill({status:503,json:{error:'列表暫時失敗'}}));
    const retry=section.getByRole('button',{name:'重新載入精華與來源',exact:true});
    await retry.click();await expect(section.getByRole('alert')).toHaveCount(2);
    await page.unroute(path);await retry.click();await expect(retry).toBeEnabled();
    await expect(section.getByRole('alert')).toHaveCount(1);
    await expect(section.getByRole('alert')).toHaveText(warning);
    await expect(section.getByLabel('活動摘要')).toHaveValue('寫入警示之後的未儲存內容');
    await expect(consent).not.toBeChecked();
    await expect(section.getByRole('button',{name:'發布已儲存精華與綁定媒體'})).toBeDisabled();
    if(status===412)await expect(section.getByRole('status')).toContainText('目前輸入保留');
    expect(writes).toBe(1);
  });

  test('a partial photo batch keeps the saved recap and successful bytes, then retries only the remaining photo',async({page,request,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'部分上傳作者'),eventId=await event(e2eAuthPool,author);
    const title=`部分成功 ${randomUUID()}`;
    await login(page,author);
    const section=await openEvent(page,eventId);
    await saveRecap(section,title);
    const summary='已儲存摘要之外，這段尚未儲存的輸入也必須保留。';
    await section.getByLabel('活動摘要').fill(summary);
    await page.getByText('補上照片或影片連結',{exact:true}).click();
    await page.getByRole('group',{name:'要補上的內容'}).getByRole('button',{name:'照片',exact:true}).click();
    const photo=await sharp({create:{width:80,height:40,channels:3,background:'#2255aa'}}).jpeg().toBuffer();
    const input=page.getByLabel('照片',{exact:true});
    // The second request reaches the real decoder and fails validation. No
    // mocked success, fabricated media row or network replay is involved.
    await input.setInputFiles([
      {name:'first.jpg',mimeType:'image/jpeg',buffer:photo},
      {name:'broken.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not an image')},
    ]);
    await page.getByRole('button',{name:'送出',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('已新增 1 張；成功項目保留，其餘尚未新增。');
    await expect(page.locator('.hl-photos img')).toHaveCount(1);
    await expect(section.getByLabel('精華標題')).toHaveValue(title);
    await expect(section.getByLabel('活動摘要')).toHaveValue(summary);
    expect(await input.evaluate(el=>Array.from((el as HTMLInputElement).files??[],file=>file.name))).toEqual(['broken.jpg']);
    const first=await boundPhoto(e2eAuthPool,eventId);
    await mediaStatus(page.request,first.media_id,200);
    await mediaStatus(request,first.media_id,404,true);
    expect(await publicItems(request,eventId)).toEqual([]);
    await input.setInputFiles({name:'repaired.jpg',mimeType:'image/jpeg',buffer:photo});
    await page.getByRole('button',{name:'送出',exact:true}).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('.hl-photos img')).toHaveCount(2);
    await expect.poll(()=>page.locator('.hl-photos img').evaluateAll(images=>images.every(img=>(img as HTMLImageElement).naturalWidth>0))).toBe(true);
    const ids=(await e2eAuthPool.query('SELECT media_id FROM community_event_outcome_media WHERE outcome_id=$1',[first.outcome_id])).rows.map(row=>row.media_id);
    expect(ids).toHaveLength(2);expect(ids).toContain(first.media_id);
    await expect(section.getByLabel('活動摘要')).toHaveValue(summary);
    await section.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
    await expect(section.getByRole('status')).toContainText('摘要草稿已儲存');
    await publishRecap(section);
    await page.reload();
    await expect(page.getByRole('region',{name:'活動精華與成果'}).getByText(summary,{exact:true})).toBeVisible();
    await expect(page.locator('.hl-photos img')).toHaveCount(2);
    for(const id of ids)await mediaStatus(request,id,200,true);
  });

  for(const width of [1280,320,390])test(`recap authoring works by keyboard in all themes at ${width}px`,async({page,e2eAuthPool},testInfo)=>{
    await page.setViewportSize({width,height:900});
    const author=await account(e2eAuthPool,'鍵盤精華作者'),eventId=await event(e2eAuthPool,author);
    await login(page,author);
    for(const [name,theme] of [['自由工坊－明亮','light'],['自由工坊－夜航','dark'],['自由工坊－敘生','versefolk']]){
      const settings=page.getByRole('button',{name:'設定',exact:true});
      await settings.click();
      await openSettingsPanel(page,'appearance');await page.getByRole('menuitemradio',{name,exact:true}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      await settings.click();
      await expect(settings).toHaveAttribute('aria-expanded','false');
      await page.goto(`/#highlights/${eventId}`);
      const section=page.getByRole('region',{name:'活動精華與成果'});
      const disclosure=section.locator('summary');
      await expect(disclosure).toBeVisible();
      await tabTo(page,disclosure);await page.keyboard.press('Enter');
      await expect(section.getByLabel('精華標題')).toBeVisible();
      // Existing drafts add selection controls before the form on later themes.
      const title=section.getByLabel('精華標題');
      await tabTo(page,title);
      await expect(title).toBeFocused();
      const text=`鍵盤 ${width} ${theme}`;
      await page.keyboard.insertText(text);
      await page.keyboard.press('Tab');
      await expect(section.getByLabel('活動摘要')).toBeFocused();
      await page.keyboard.insertText('用鍵盤完成摘要並選擇公開範圍；不代表出席或平台驗收。');
      await page.keyboard.press('Tab');
      await expect(section.getByLabel('發布範圍')).toBeFocused();
      await page.keyboard.press('End');
      await expect(section.getByLabel('發布範圍')).toHaveValue('public');
      const save=section.getByRole('button',{name:'儲存私人草稿',exact:true});
      await tabTo(page,save);await page.keyboard.press('Enter');
      await expect(section.getByRole('status')).toContainText('摘要草稿已儲存');
      const consent=section.getByLabel('我有權向所選範圍發布摘要、連結與綁定媒體，已保留真實作者及來源，並取得涉及人物所需同意。');
      await expect(consent).toBeEnabled();
      await tabTo(page,consent);await expect(consent).toBeFocused();
      await page.keyboard.press('Space');await expect(consent).toBeChecked();
      await expect(section.getByRole('button',{name:'發布已儲存精華與綁定媒體'})).toBeEnabled();
      await page.keyboard.press('Tab');
      await expect(section.getByRole('button',{name:'發布已儲存精華與綁定媒體'})).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(section.getByRole('status')).toHaveText('活動精華已依所選範圍發布。');
      await expect(section.getByRole('heading',{name:text,exact:true})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${theme}/${width} page width`).toBe(true);
      await testInfo.attach(`event-outcome-${width}-${theme}`,{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
      await page.goto('/#home');
    }
  });

  test('an author keeps draft photos private, explicitly publishes, then withdraws recap and bytes',async({page,browser,request,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'精華作者'),viewer=await account(e2eAuthPool,'另一位會員');
    const eventId=await event(e2eAuthPool,author),title=`公開精華 ${randomUUID()}`,photo='草稿綁定照片';
    await login(page,author);
    const section=await openEvent(page,eventId);
    await saveRecap(section,title);
    await addPhoto(page,photo);
    const binding=await boundPhoto(e2eAuthPool,eventId);
    await mediaStatus(page.request,binding.media_id,200);
    expect(await publicItems(request,eventId)).toEqual([]);
    await mediaStatus(request,binding.media_id,404,true);
    const other=await browser.newContext({baseURL:new URL(page.url()).origin});
    try{
      const member=await other.newPage();await login(member,viewer);
      await openEvent(member,eventId);
      await expect(member.getByRole('heading',{name:title,exact:true})).toHaveCount(0);
      await expect(member.locator('.hl-photos img')).toHaveCount(0);
      expect((await member.request.get(`/api/v1/event-outcomes/${binding.outcome_id}`)).status()).toBe(404);
      await mediaStatus(member.request,binding.media_id,404);
      await publishRecap(section);
      expect((await publicItems(request,eventId)).map(item=>item.title)).toContain(title);
      await mediaStatus(request,binding.media_id,200,true);
      await member.reload();
      await expect(member.getByRole('heading',{name:title,exact:true})).toBeVisible();
      await expect(member.locator('.hl-photos img')).toHaveCount(1);
      await section.getByRole('button',{name:'撤下這份精華',exact:true}).click();
      await expect(section.getByRole('status')).toContainText('精華已撤下');
      expect(await publicItems(request,eventId)).toEqual([]);
      expect((await request.get(`/api/v1/public/event-outcomes/${binding.outcome_id}`)).status()).toBe(404);
      await mediaStatus(request,binding.media_id,404,true);
      await mediaStatus(member.request,binding.media_id,404);
      await member.reload();
      await expect(member.getByRole('heading',{name:title,exact:true})).toHaveCount(0);
      await expect(member.locator('.hl-photos img')).toHaveCount(0);
      await expect(section.getByText(`${title} · 已撤下`,{exact:true})).toBeVisible();
    }finally{await other.close();}
  });

  for(const flag of [true,false,undefined]) test(`work backlink uses the boot setting (${String(flag)}) without another site read`,async({page,e2eAuthPool})=>{
    await page.setViewportSize({width:390,height:844});
    const author=await account(e2eAuthPool,'作品作者'), eventId=await event(e2eAuthPool,author);
    const workId=randomUUID(),draftId=randomUUID(),workTitle=`作品 ${workId}`,recapTitle=`會員精華 ${workId}`;
    await e2eAuthPool.query(`INSERT INTO showcases(showcase_id,community_id,owner_ref,title,description,artifact_ref,status,visibility,consent_recorded_at)
      VALUES($1,$2,$3,$4,'作者自己的成果摘要',$5,'published','community',now()),
      ($6,$2,$3,'私人作品草稿','不應出現',$7,'draft','private',NULL)`,[workId,COMMUNITY,author.id,workTitle,`artifact:${workId}`,draftId,`artifact:${draftId}`]);
    await login(page,author);
    const section=await openEvent(page,eventId);
    await section.getByLabel('精華標題').fill(recapTitle);
    await section.getByLabel('活動摘要').fill('這是作者的社群成果精華。');
    await section.getByLabel('發布範圍').selectOption('community');
    await section.getByLabel(new RegExp(`社群作品 · ${workTitle}`)).check();
    await section.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
    await expect(section.getByRole('status')).toContainText('摘要草稿已儲存');
    await publishRecap(section);
    const reads:number[]=[], scopes:string[]=[];
    await page.route('**/api/v1/site?projection=flags',async route=>{
      const response=await route.fetch(),raw=await response.text(),json=JSON.parse(raw);
      reads.push(Buffer.byteLength(raw));
      if(flag===undefined){if(reads.length===1)delete json.event_outcomes_enabled;}else json.event_outcomes_enabled=flag;
      await route.fulfill({response,json});
    });
    page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.includes('/event-outcome-backlinks/work/'))scopes.push(path);});
    await page.goto('/#home');await page.reload();
    await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
    await expect.poll(()=>reads.length).toBeGreaterThan(0);
    const boot=reads.length;
    await navigate(page,'作品與合作');
    const card=page.locator(`#showcase-${workId}`);
    await expect(card).toContainText(workTitle);
    await expect(card).toContainText('作品作者');
    await expect(page.locator(`#showcase-${draftId}`)).toHaveCount(0);
    if(flag!==false){
      await expect(card.getByRole('link',{name:new RegExp(recapTitle)})).toBeVisible();
      expect(scopes).toContain(`/api/v1/event-outcome-backlinks/work/${workId}`);
    }else {
      await page.waitForLoadState('networkidle');
      await expect(card.getByRole('region',{name:'來自哪場活動'})).toHaveCount(0);
      expect(scopes).not.toContain(`/api/v1/event-outcome-backlinks/work/${workId}`);
    }
    console.log('work-site',String(flag),{boot,later:reads.length-boot,decodedBytes:reads});
    expect(reads.length-boot).toBe(flag===undefined?1:0);
    expect(scopes).not.toContain(`/api/v1/event-outcome-backlinks/work/${draftId}`);
  });

  test('withdrawing a browser-authored squad source hides its downstream recap, media and backlinks',async({page,request,e2eAuthPool})=>{
    const author=await account(e2eAuthPool,'小隊成果作者'),eventId=await event(e2eAuthPool,author);
    const name=`成果小隊 ${randomUUID().slice(0,8)}`,source=`作者成果 ${randomUUID().slice(0,8)}`,title=`引用精華 ${randomUUID().slice(0,8)}`;
    await page.setViewportSize({width:390,height:844});
    const siteReads:number[]=[], scopedReads:string[]=[];
    await page.route('**/api/v1/site?projection=flags',async route=>{const response=await route.fetch();siteReads.push(Buffer.byteLength(await response.text()));await route.fulfill({response});});
    page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.includes('/event-outcome-backlinks/squad_outcome/'))scopedReads.push(path);});
    await login(page,author);await expect.poll(()=>siteReads.length).toBeGreaterThan(0);const boot=siteReads.length;
    await navigate(page,'小隊集合');
    await page.getByRole('button',{name:'成立一支小隊',exact:true}).click();
    const create=page.locator('form').filter({has:page.getByRole('heading',{name:'成立一支小隊'})});
    await create.getByLabel('小隊名稱').fill(name);
    await create.getByLabel('小隊類型').selectOption('coaching');
    await create.getByLabel('我們想一起完成什麼').fill('整理作者可公開的練習成果。');
    await create.getByRole('button',{name:'成立小隊'}).click();
    const squad=page.getByRole('region',{name:'小隊成果'});
    await squad.getByLabel('成果標題').fill(source);
    await squad.getByLabel('成果摘要').fill('作者自己的成果摘要，不含任何私人對話。');
    await squad.getByRole('button',{name:'儲存私人草稿',exact:true}).click();
    await expect(squad.getByRole('status')).toHaveText('私人草稿已儲存；尚未發布。');
    const sourceId=(await e2eAuthPool.query('SELECT outcome_id FROM member_squad_outcomes WHERE author_ref=$1 AND title=$2',[author.id,source])).rows[0].outcome_id as string;
    expect((await request.get(`/api/v1/public/squad-outcomes/${sourceId}`)).status()).toBe(404);
    expect(scopedReads).not.toContain(`/api/v1/event-outcome-backlinks/squad_outcome/${sourceId}`);
    await expect(squad.getByRole('button',{name:'依所選範圍發布已儲存草稿'})).toBeDisabled();
    await squad.getByLabel('發布範圍').selectOption('public');
    await squad.getByLabel('我有權發布文字與來源、已取得涉及人物所需同意，並同意向所選範圍分享作者與小隊名稱。這不是平台正式驗收。').check();
    await squad.getByRole('button',{name:'依所選範圍發布已儲存草稿'}).click();
    await expect(squad.getByRole('status')).toHaveText('成果已依所選範圍發布。');
    expect((await request.get(`/api/v1/public/squad-outcomes/${sourceId}`)).status()).toBe(200);
    await expect.poll(()=>scopedReads).toContain(`/api/v1/event-outcome-backlinks/squad_outcome/${sourceId}`);
    const publisherReads=siteReads.length-boot;
    const section=await openEvent(page,eventId);
    await saveRecap(section,title,source);await addPhoto(page,'來源綁定照片');await publishRecap(section);
    const binding=await boundPhoto(e2eAuthPool,eventId);
    await mediaStatus(request,binding.media_id,200,true);
    const backlinks=await request.get(`/api/v1/public/event-outcome-backlinks/squad_outcome/${sourceId}`);
    expect(backlinks.status()).toBe(200);
    expect((await backlinks.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({outcome_id:binding.outcome_id})]));
    // Fresh shell/client: the detail must not rely on the publisher's fallback cache.
    await page.goto('/#home');await page.reload();
    await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
    await page.waitForLoadState('networkidle');
    const detailBoot=siteReads.length;
    await page.goto(`/#squad-outcomes/${sourceId}`);
    await expect(page.getByRole('heading',{name:source,exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:new RegExp(title)})).toBeVisible();
    console.log('squad-site',{publisherReads,detailReads:siteReads.length-detailBoot,decodedBytes:siteReads});
    const detailReads=siteReads.length-detailBoot;
    await navigate(page,'小隊集合');
    await page.getByLabel('搜尋小隊',{exact:true}).fill(name);
    await page.getByRole('button',{name:`查看小隊：${name}`,exact:true}).click();
    await page.getByRole('region',{name:'小隊成果'}).getByRole('button',{name:'撤下這份成果',exact:true}).click();
    await expect(page.getByRole('region',{name:'小隊成果'}).getByRole('status')).toContainText('成果已撤下');
    expect((await request.get(`/api/v1/public/squad-outcomes/${sourceId}`)).status()).toBe(404);
    expect((await request.get(`/api/v1/public/event-outcome-backlinks/squad_outcome/${sourceId}`)).status()).toBe(404);
    expect(await publicItems(request,eventId)).toEqual([]);
    expect((await request.get(`/api/v1/public/event-outcomes/${binding.outcome_id}`)).status()).toBe(404);
    await mediaStatus(request,binding.media_id,404,true);
    await openEvent(page,eventId);
    await expect(page.getByRole('region',{name:'活動精華與成果'}).getByRole('heading',{name:title,exact:true})).toHaveCount(0);
    await expect(page.locator('.hl-photos img')).toHaveCount(0);
    await mediaStatus(page.request,binding.media_id,404);
    const own=await page.request.get(`/api/v1/event-outcomes/${binding.outcome_id}`);
    expect(own.status()).toBe(200);
    expect((await own.json()).refs).toEqual([expect.objectContaining({kind:'squad_outcome',id:sourceId,unavailable:true})]);
    expect(publisherReads).toBe(0);
    expect(detailReads).toBe(0);
  });
});
