import {openAccountSettings} from './navigation.js';
import {openSettingsPanel} from './settings-menu-helpers.js';
import {randomUUID} from 'node:crypto';
import {test,expect,type Page} from './fixtures.js';
import {navigate,navigateAdmin} from './navigation.js';
import {answerGuildQuestions,quickJoin} from './quick-join.js';
async function openFilters(page:Page){
  const filters=page.locator('.friends-panel .friends-filters');
  await expect(filters).toBeVisible();
  if(!(await filters.evaluate(element=>(element as HTMLDetailsElement).open)))await filters.locator('> summary').click();
}
async function signup(page:Page,name:string,start=true,guild='guild_ai_vibe'){
  if(start)await page.goto('/');
  await page.getByRole('button',{name:'免費加入',exact:true}).click();
  await page.getByLabel('社群顯示名稱',{exact:true}).fill(name);
  await page.getByLabel('電子郵件',{exact:true}).fill(`connections-${randomUUID()}@example.test`);
  await page.getByLabel('密碼',{exact:true}).fill('freedom-connections-password');
  await page.getByRole('button',{name:'建立帳號，先逛工坊',exact:true}).click();
  await expect(page.getByRole('heading',{name:`${name}，歡迎來到自由工坊。`})).toBeVisible();
  await quickJoin(page,guild);
}
test('mobile newcomer sees all guilds, can filter and enters after one choice without an assessment',async({page})=>{
  await page.setViewportSize({width:320,height:720});await page.goto('/');
  await page.getByRole('button',{name:'免費加入',exact:true}).click();
  await page.getByLabel('社群顯示名稱',{exact:true}).fill('手機快速參與者');
  await page.getByLabel('電子郵件',{exact:true}).fill(`quick-${randomUUID()}@example.test`);
  await page.getByLabel('密碼',{exact:true}).fill('freedom-connections-password');
  await page.getByRole('button',{name:'建立帳號，先逛工坊',exact:true}).click();
  const quick=page.getByRole('region',{name:'快速加入公會'});
  await expect(quick.getByRole('radio')).toHaveCount(4);
  await quick.getByRole('button',{name:'查看全部公會',exact:true}).click();
  await expect(quick.getByRole('radio')).toHaveCount(20);
  await quick.locator('.quick-filter-disclosure > summary').click();
  await quick.getByRole('button',{name:'影音與創作',exact:true}).click();await expect(quick.getByRole('radio')).toHaveCount(6);
  await quick.getByRole('button',{name:'全部主題',exact:true}).click();await expect(quick.getByRole('radio')).toHaveCount(20);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/issue-42-quick-entry-320.png',fullPage:true});
  await quick.locator('input[value="guild_ai_vibe"]').check();
  await quick.getByRole('button',{name:/下一步：回答 \d+ 個小問題/}).click();
  await answerGuildQuestions(quick);
  await quick.getByRole('button',{name:'加入公會，開始參與'}).click();
  await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();
  await navigate(page,'我的定位');await expect(page.getByText('已選擇公會',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'補充／繼續探索定位'})).toBeVisible();
  await navigate(page,'技能書架');await expect(page.getByRole('region',{name:'已解鎖技能書',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('a shared card opens anonymously, survives reload, rotates and can be disabled',async({page,browser})=>{
  await signup(page,'分享名片作者');await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();await navigate(page,'我的名片');await openAccountSettings(page,'分享名片設定（免登入）');
  const settings=page.getByRole('region',{name:'分享我的工坊名片'});
  await expect(settings.getByRole('checkbox',{name:'在分享頁顯示我的頭像'})).not.toBeChecked();
  await settings.getByRole('button',{name:'建立分享連結'}).click();
  const openCard=settings.getByRole('link',{name:'開啟名片',exact:true});
  await expect(openCard).toBeVisible();
  const first=await openCard.getAttribute('href'),guestContext=await browser.newContext({viewport:{width:320,height:720}}),guest=await guestContext.newPage();
  try{
    await guest.goto(first!);await expect(guest.getByRole('heading',{name:'分享名片作者的工坊名片'})).toBeVisible();await expect(guest.getByRole('button',{name:'加入自由工坊／登入'})).toBeVisible();
    await guest.reload();await expect(guest.getByRole('heading',{name:'分享名片作者的工坊名片'})).toBeVisible();expect(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await guest.screenshot({path:'test-results/issue-42-public-card-320.png',fullPage:true});
    await settings.getByRole('button',{name:'更新連結',exact:true}).click();await expect(openCard).not.toHaveAttribute('href',first!);const second=await openCard.getAttribute('href');
    await guest.reload();await expect(guest.getByRole('heading',{name:'暫時無法開啟這張名片'})).toBeVisible();
    await guest.goto(second!);await expect(guest.getByRole('heading',{name:'分享名片作者的工坊名片'})).toBeVisible();
    await settings.getByRole('button',{name:'停用分享'}).click();await expect(settings.getByRole('button',{name:'建立分享連結'})).toBeVisible();await guest.reload();await expect(guest.getByRole('heading',{name:'暫時無法開啟這張名片'})).toBeVisible();
  }finally{await guestContext.close();}
});
test('invited visitor signs up, returns to the card and becomes a friend only after acceptance',async({page,browser})=>{
  await signup(page,'邀請發起人');await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();await navigate(page,'我的名片');await openAccountSettings(page,'分享名片設定（免登入）');
  const sharing=page.getByRole('region',{name:'分享我的工坊名片'});await sharing.getByRole('button',{name:'建立分享連結'}).click();const openCard=sharing.getByRole('link',{name:'開啟名片',exact:true});await expect(openCard).toBeVisible();const url=await openCard.getAttribute('href');
  const context=await browser.newContext(),guest=await context.newPage();let releaseAccept=()=>{};
  try{
    await guest.goto(url!);await guest.getByRole('button',{name:'加入自由工坊／登入'}).click();await signup(guest,'受邀共創夥伴',false);
    await expect(guest.getByRole('heading',{name:'邀請發起人的工坊名片'})).toBeVisible();await guest.getByRole('button',{name:'邀請成為好友',exact:true}).click();await expect(guest.getByText('好友邀請待回覆',{exact:true})).toBeVisible();
    await guest.getByRole('button',{name:'返回會員首頁'}).click();await navigate(guest,'我的好友');await openFilters(guest);await guest.getByRole('button',{name:'送出的邀請',exact:true}).click();await expect(guest.locator('.friends-panel').getByRole('heading',{name:'邀請發起人',exact:true})).toBeVisible();
    await navigate(page,'我的好友');await page.getByRole('button',{name:'查看邀請',exact:true}).click();const friend=page.locator('.friends-panel .directory-member').filter({has:page.getByRole('heading',{name:'受邀共創夥伴',exact:true})});
    let accepted=false;const acknowledgement=new Promise<void>(resolve=>{releaseAccept=resolve;});
    await page.route('**/api/v1/friends/*/accept',async route=>{const response=await route.fetch();expect(response.status()).toBe(200);accepted=true;await acknowledgement;await route.fulfill({response});});
    await friend.getByRole('button',{name:'接受邀請'}).click();await expect.poll(()=>accepted).toBe(true);
    await openFilters(page);await page.getByRole('button',{name:'我的好友',exact:true}).last().click();await expect(page.locator('.friends-panel').getByRole('heading',{name:'受邀共創夥伴',exact:true})).toBeVisible();
    const refreshed=page.waitForResponse(response=>response.request().method()==='GET'&&response.url().includes('/api/v1/friends/directory?')&&new URL(response.url()).searchParams.get('limit')!=='1');releaseAccept();expect(new URL((await refreshed).url()).searchParams.get('scope')).toBe('accepted');
    await expect(page.locator('.friends-panel').getByRole('heading',{name:'受邀共創夥伴',exact:true})).toBeVisible();
    await openFilters(page);await page.getByRole('button',{name:'我的好友',exact:true}).last().click();await expect(page.locator('.friends-panel').getByRole('heading',{name:'受邀共創夥伴',exact:true})).toBeVisible();
    await openFilters(page);await page.getByLabel('搜尋好友名稱').fill('受邀共創夥伴');await expect(page.locator('.friends-panel .directory-member')).toHaveCount(1);await page.screenshot({path:'test-results/issue-42-friends-desktop.png',fullPage:true});
    await page.setViewportSize({width:320,height:720});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'test-results/issue-42-friends-320.png',fullPage:true});
    await navigate(guest,'會員首頁');await navigate(guest,'我的好友');await expect(guest.locator('.friends-panel').getByRole('heading',{name:'邀請發起人',exact:true})).toBeVisible();
  }finally{releaseAccept();await context.close();}
});
test('home recommends a shared-guild member and guild topic filtering works in all themes',async({page,browser})=>{
  const context=await browser.newContext({baseURL:new URL(test.info().project.use.baseURL as string).origin}),candidate=await context.newPage();
  try{
    await signup(candidate,'共讀推薦夥伴',true,'guild_human_design');await expect(candidate.getByRole('heading',{name:'動態',level:1})).toBeVisible();
    await signup(page,'共讀探索者',true,'guild_human_design');await expect(page.getByRole('heading',{name:'動態',level:1})).toBeVisible();
    await page.locator('.home-personal > summary').click();
    const recommendation=page.getByRole('region',{name:'認識一位工坊夥伴'});await expect(recommendation.getByRole('heading',{name:'共讀推薦夥伴',exact:true})).toBeVisible();await expect(recommendation.getByText('你們都加入了人類圖研究所')).toBeVisible();
    await recommendation.getByRole('button',{name:'查看名片'}).click();await expect(recommendation.locator('.member-card')).toBeVisible();await recommendation.getByRole('button',{name:'換一位'}).click();await expect(recommendation.locator('.connection-person h3')).not.toHaveText('共讀推薦夥伴');
    await navigate(page,'職業公會');await page.locator('.guild-topic-disclosure > summary').click();await page.getByRole('button',{name:'AI 與技術',exact:true}).click();await expect(page.locator('.guild-card')).toHaveCount(8);await expect(page.locator('.guild-card').filter({hasText:'音樂創作與MV公會'})).toHaveCount(0);
    const settingsButton=page.getByRole('button',{name:'設定',exact:true});
    for(const [name,theme] of [['自由工坊－明亮','light'],['自由工坊－夜航','dark'],['自由工坊－敘生','versefolk']]){
      if(await settingsButton.getAttribute('aria-expanded')!=='true')await settingsButton.click();
      await openSettingsPanel(page,'appearance');await page.getByRole('menuitemradio',{name,exact:true}).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    }
    await settingsButton.click();
    await page.setViewportSize({width:320,height:720});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'test-results/issue-42-guild-tags-320.png',fullPage:true});
  }finally{await context.close();}
});
test('admin reads a transparent rules report and requests only a due refresh',async({page})=>{
  let refreshes=0;
  await page.route('**/admin/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/bootstrap'))return route.fulfill({json:{admin:{admin_id:'fixture-admin',display_name:'管理者',email:'fixture@example.test',role:'super_admin',community_id:'fixture'},csrf_token:'synthetic-csrf',summary:{members:1,active_members:1,pending_guild_applications:0,guilds:0,admins:1},available_skill_books:[]}});
    if(path.includes('/guild-discovery')){if(route.request().method()==='POST')refreshes++;return route.fulfill({json:{generated_at:null,next_attempt_at:null,ai_configured:false,report:{method:'rules',ai_status:'not_configured',catalog_count:18,pairs:[{guild_keys:['guild_ai_vibe','guild_ai_field'],names:['AI 開發公會','AI 導入與驗證公會'],reason:'共同 AI 主題',difference:'開發與驗證的目的不同',suggestion:'clarify',shared_topics:['AI 與技術'],shared_books:[]}]}}});}
    return route.fulfill({json:{items:[],next_offset:null}});
  });
  await page.goto('/admin');await navigateAdmin(page,'公會管理');await page.getByText('公會設定',{exact:true}).click();await page.getByRole('button',{name:'查看分析'}).click();await expect(page.getByText('AI 開發公會 × AI 導入與驗證公會')).toBeVisible();await expect(page.getByText('AI 分析尚未啟用；管理者可依部署文件設定分析模型。目錄比對仍可使用。')).toBeVisible();
  await page.getByRole('button',{name:'更新到期分析'}).click();await expect.poll(()=>refreshes).toBe(1);await expect(page.getByText('分析不會改動公會、會員或技能書。下一次可更新：尚未排定。')).toBeVisible();
});

function recommendationFixture(nickname:string,next_offset:number){
  return {items:[{member:{user_id:'11111111-1111-4111-8111-111111111111',nickname,last_seen_at:null,is_online:false,positioning_title:null,primary_guild:null,secondary_guilds:[],capabilities:[],equipment:[],contacts:{},is_self:false,friendship:{state:'none'}},reason:'認識不同領域的工坊夥伴'}],total:2,next_offset};
}
test('recommendation retries the failed next offset and coalesces clicks',async({page})=>{
  const offsets:number[]=[];let fail=true,release=()=>{};
  await page.route('**/api/v1/members/recommendations?*',async route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get('offset'));offsets.push(offset);
    if(offset===1&&fail){
      if(offsets.length===3)await new Promise<void>(resolve=>{release=resolve;});
      return route.fulfill({status:503,json:{error:{code:'temporarily_unavailable',message:'推薦暫時無法讀取'}}});
    }
    return route.fulfill({json:recommendationFixture(offset===0?'第一位測試夥伴':'第二位測試夥伴',offset===0?1:0)});
  });
  try{
    await signup(page,'推薦重試探索者');await page.locator('.home-personal > summary').click();
    const panel=page.getByRole('region',{name:'認識一位工坊夥伴'}),swap=panel.getByRole('button',{name:'換一位',exact:true});
    await expect(panel.getByRole('heading',{name:'第一位測試夥伴',exact:true})).toBeVisible();expect(offsets).toEqual([0]);
    await swap.click();const retry=panel.getByRole('button',{name:'重讀推薦',exact:true});await expect(retry).toBeVisible();await expect(swap).toBeDisabled();expect(offsets).toEqual([0,1]);
    await retry.evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click();});
    await expect.poll(()=>offsets).toEqual([0,1,1]);await expect(panel.getByRole('status')).toHaveText('正在找可以認識的夥伴…');await expect(swap).toBeDisabled();
    release();await expect(retry).toBeVisible();expect(offsets).toEqual([0,1,1]);
    fail=false;await retry.click();await expect(panel.getByRole('heading',{name:'第二位測試夥伴',exact:true})).toBeVisible();expect(offsets).toEqual([0,1,1,1]);await expect(retry).toHaveCount(0);
  }finally{release();}
});
test('initial recommendation retry and acknowledged invitation refresh both start at zero',async({page})=>{
  const offsets:number[]=[];let first=true,invites=0;
  await page.route('**/api/v1/members/recommendations?*',route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get('offset'));offsets.push(offset);
    if(first){first=false;return route.fulfill({status:503,json:{error:{code:'temporarily_unavailable',message:'推薦暫時無法讀取'}}});}
    return route.fulfill({json:recommendationFixture(offset===0?'初始測試夥伴':'受邀測試夥伴',offset+1)});
  });
  // UI acknowledgement only: synthetic response, no real friendship is claimed.
  await page.route('**/api/v1/friends/11111111-1111-4111-8111-111111111111/request',route=>{expect(route.request().method()).toBe('POST');invites++;return route.fulfill({json:{state:'pending'}});});
  await signup(page,'推薦邀請探索者');await page.locator('.home-personal > summary').click();
  const panel=page.getByRole('region',{name:'認識一位工坊夥伴'});
  await panel.getByRole('button',{name:'重讀推薦',exact:true}).click();await expect(panel.getByRole('heading',{name:'初始測試夥伴',exact:true})).toBeVisible();expect(offsets).toEqual([0,0]);
  await panel.getByRole('button',{name:'換一位',exact:true}).click();await expect(panel.getByRole('heading',{name:'受邀測試夥伴',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'邀請成為好友',exact:true}).click();await expect(panel.getByRole('heading',{name:'初始測試夥伴',exact:true})).toBeVisible();expect(offsets).toEqual([0,0,1,0]);expect(invites).toBe(1);
});

// Open the same opt-in capability URL carried by the onsite card QR. No camera
// permission, scan tracking, automatic friendship or attendance is involved.
test('reciprocal card visit accepts only by consent and an unknown ACK keeps the original command',async({page,browser})=>{
  await signup(page,'現場受邀會員');await navigate(page,'我的名片');await openAccountSettings(page,'分享名片設定（免登入）');
  const sharing=page.getByRole('region',{name:'分享我的工坊名片'});await sharing.getByRole('button',{name:'建立分享連結'}).click();
  const ownLink=sharing.getByRole('link',{name:'開啟名片',exact:true});await expect(ownLink).toHaveAttribute('href',/\/member-cards\/[A-Za-z0-9_-]{43}$/);
  const ownUrl=await ownLink.getAttribute('href');
  const context=await browser.newContext({baseURL:test.info().project.use.baseURL as string}),peer=await context.newPage();
  const attempts:{url:string;body:string|null;key:string|undefined;version:string|undefined}[]=[];
  let acceptedBody:unknown;
  try{
    await peer.goto(ownUrl!);await peer.getByRole('button',{name:'加入自由工坊／登入'}).click();await signup(peer,'現場邀請會員',false);
    await expect(peer.getByRole('button',{name:'接受好友邀請',exact:true})).toHaveCount(0);
    await peer.getByRole('button',{name:'邀請成為好友',exact:true}).click();await expect(peer.getByText('好友邀請待回覆',{exact:true})).toBeVisible();
    await expect(peer.getByRole('button',{name:'接受好友邀請',exact:true})).toHaveCount(0);
    await peer.getByRole('button',{name:'返回會員首頁'}).click();await navigate(peer,'我的名片');await openAccountSettings(peer,'分享名片設定（免登入）');
    const peerSharing=peer.getByRole('region',{name:'分享我的工坊名片'});await peerSharing.getByRole('button',{name:'建立分享連結'}).click();
    const peerLink=peerSharing.getByRole('link',{name:'開啟名片',exact:true});await expect(peerLink).toHaveAttribute('href',/\/member-cards\/[A-Za-z0-9_-]{43}$/);
    const peerUrl=await peerLink.getAttribute('href');
    await page.route('**/api/v1/friends/*/accept',async route=>{
      const request=route.request(),headers=request.headers();attempts.push({url:request.url(),body:request.postData(),key:headers['idempotency-key'],version:headers['if-match']});
      if(attempts.length===1){const response=await route.fetch();expect(response.status()).toBe(200);acceptedBody=await response.json();return route.abort('failed');}
      if(attempts.length===2)return route.fulfill({status:403,json:{type:'about:blank',title:'Forbidden',status:403,code:'capability_denied',detail:'目前無法確認原操作'}});
      return route.fulfill({json:acceptedBody});
    });
    await page.setViewportSize({width:320,height:720});await page.goto(peerUrl!);
    const accept=page.getByRole('button',{name:'接受好友邀請',exact:true});await expect(accept).toBeVisible();
    await expect(page.getByText('對方已邀請你成為好友。接受後，雙方可看見彼此設定為「好友」可見的內容。',{exact:true})).toBeVisible();
    expect(attempts).toHaveLength(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await accept.evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click();});
    const retry=page.getByRole('button',{name:'重試原好友操作',exact:true});await expect(retry).toBeVisible();expect(attempts).toHaveLength(1);
    await page.getByRole('button',{name:'重新讀取好友狀態',exact:true}).click();await expect(page.getByText('你們已是好友',{exact:true})).toBeVisible();
    await expect(retry).toBeVisible();await expect(page.getByRole('button',{name:'返回會員首頁'})).toBeDisabled();
    await retry.click();await expect(retry).toBeEnabled();expect(attempts).toHaveLength(2);expect(attempts[1]).toEqual(attempts[0]);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByText('你們已是好友',{exact:true})).toBeVisible();await expect(retry).toBeVisible();
    await retry.click();await expect(retry).toHaveCount(0);await expect(page.getByText('你們已是好友',{exact:true})).toBeVisible();
    expect(attempts).toHaveLength(3);expect(attempts[2]).toEqual(attempts[0]);expect(attempts[0].key).toBeTruthy();expect(attempts[0].version).toBeTruthy();
    await expect(page.getByRole('button',{name:'返回會員首頁'})).toBeEnabled();
  }finally{await context.close();}
});

test('normal mobile home does not fetch closed recommendations or member directory and opening once preserves its state',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const scripts:Promise<string>[]=[],offsets:number[]=[];
  let definitions=0,writes=0;
  page.on('response',response=>{if(response.request().resourceType()==='script')scripts.push(response.text());});
  page.on('request',request=>{const path=new URL(request.url()).pathname;if(request.method()==='GET'&&path==='/api/v1/assessment-definition')definitions++;if(request.method()==='POST'&&path.includes('/friends/'))writes++;});
  await page.route('**/api/v1/members/recommendations?*',route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get('offset'));offsets.push(offset);
    return route.fulfill({json:recommendationFixture(offset===0?'首位測試夥伴':'下一位測試夥伴',offset===0?1:0)});
  });
  const marker='上一個好友操作結果尚未確認；請重試原操作，不會另送一份邀請。切換搜尋不會取消這次操作。';
  const seen=async()=>{await page.waitForLoadState('networkidle');return (await Promise.all(scripts)).some(js=>js.includes(marker));};
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
  const personal=page.locator('.home-personal'),summary=personal.locator(':scope > summary');
  await expect(summary).toBeVisible();
  const initialDirectory=await seen(),initialOffsets=[...offsets],initialDefinitions=definitions;
  expect(await personal.evaluate(node=>(node as HTMLDetailsElement).open)).toBe(false);
  await summary.click();
  const panel=page.getByRole('region',{name:'認識一位工坊夥伴'});
  await expect(panel.getByRole('heading',{name:'首位測試夥伴',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'編輯個人頁',exact:true})).toBeVisible();
  const openedDirectory=await seen(),openedDefinitions=definitions;
  await panel.getByRole('button',{name:'換一位',exact:true}).click();
  await expect(panel.locator('.connection-person').getByRole('heading',{name:'下一位測試夥伴',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'查看名片',exact:true}).click();
  await expect(panel.locator('.member-card')).toBeVisible();
  await summary.click();await summary.click();
  await expect(panel.locator('.connection-person').getByRole('heading',{name:'下一位測試夥伴',exact:true})).toBeVisible();
  await expect(panel.locator('.member-card')).toBeVisible();
  expect(offsets).toEqual([0,1]);expect(writes).toBe(0);
  console.log('home-recommendation',{initialDirectory,initialOffsets,initialDefinitions,openedDirectory,openedDefinitions});
  expect(initialDirectory).toBe(false);
  expect(initialOffsets).toEqual([]);
  expect(openedDirectory).toBe(true);
  expect(openedDefinitions).toBe(initialDefinitions+1);
});

test('slow recommendation module does not block home summary or issue friend commands and reopens once',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release=()=>{},started=0,writes=0;const held=new Promise<void>(resolve=>{release=resolve;});
  const offsets:number[]=[];
  await page.route('**/assets/MemberRecommendations-*.js',async route=>{started++;await held;await route.continue();});
  await page.route('**/api/v1/members/recommendations?*',route=>{
    offsets.push(Number(new URL(route.request().url()).searchParams.get('offset')));
    return route.fulfill({json:recommendationFixture('延遲載入測試夥伴',1)});
  });
  page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.includes('/friends/'))writes++;});
  try{
    await page.goto('/');
    await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
    await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
    await page.getByRole('button',{name:'登入',exact:true}).click();
    await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
    const personal=page.locator('.home-personal'),summary=personal.locator(':scope > summary');
    await expect(summary).toBeVisible();
    expect(started).toBe(0);expect(offsets).toEqual([]);
    // Guides and retry recovery also open the native disclosure programmatically.
    await personal.evaluate(node=>{(node as HTMLDetailsElement).open=true;});
    await expect.poll(()=>started).toBe(1);
    await expect(page.getByRole('link',{name:'編輯個人頁',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'邀請成為好友',exact:true})).toHaveCount(0);
    await summary.click();await summary.click();
    expect(started).toBe(1);expect(offsets).toEqual([]);
    release();
    const panel=page.getByRole('region',{name:'認識一位工坊夥伴'});
    await expect(panel.getByRole('heading',{name:'延遲載入測試夥伴',exact:true})).toBeVisible();
    expect(offsets).toEqual([0]);expect(writes).toBe(0);
  }finally{release();}
});
