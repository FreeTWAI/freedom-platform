import {test,expect,type Page} from './fixtures.js';
import {signOut} from './navigation.js';
import {DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';

const directory=(url:URL)=>url.pathname==='/api/v1/guilds/directory'&&(!url.search||url.search==='?projection=labels');
const shares=(url:URL)=>url.pathname==='/api/v1/shares';
const guild='guild_marketing';
function barrier(){let release!:()=>void;const promise=new Promise<void>(resolve=>{release=resolve;});return {promise,release};}
function item(title:string,object_type:'game'|'link'='game'){return {share_id:crypto.randomUUID(),title,guild_key:guild,object_type};}
const names=(name:string)=>({items:[{guild_key:guild,name}]});
const list=(page:Page)=>page.getByRole('region',{name:'大家的分享',exact:true});
async function logIn(page:Page,index=0){
  await page.getByLabel('電子郵件',{exact:true}).fill(DEMO_USERS[index].email);
  await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('button',{name:/^(想分享什麼？|繼續編輯你的貼文…|繼續確認剛才的貼文…) 建立貼文$/})).toBeVisible();
}
async function prepare(page:Page){
  await page.setViewportSize({width:390,height:844});
  await page.route(url=>!['127.0.0.1','localhost'].includes(url.hostname),route=>route.abort());
  await page.goto('/#home');await logIn(page);
}

test('share results, filter and next page are usable before optional guild labels settle',async({page})=>{
  await prepare(page);
  const held=barrier();let labelReads=0,shareReads=0;
  const initial=item('合成初始分享','link'),first=item('篩選後遊戲'),next=item('下一頁遊戲');
  await page.route(directory,async route=>{labelReads++;await held.promise;await route.fulfill({json:names('合成行銷公會')}).catch(()=>{});});
  await page.route(shares,route=>{
    shareReads++;
    const q=new URL(route.request().url()).searchParams;
    return route.fulfill({json:q.get('type')==='game'
      ?q.get('offset')==='1'?{items:[first,next],next_offset:null}:{items:[first],next_offset:1}
      :{items:[initial],next_offset:null}});
  });
  try{
    const response=page.waitForResponse(r=>shares(new URL(r.url())));
    await page.goto('/#explore');expect((await response).status()).toBe(200);
    await expect.poll(()=>labelReads).toBe(1);
    await expect(list(page).getByRole('link',{name:initial.title})).toBeVisible({timeout:3000});
    expect((await list(page).getByRole('link',{name:initial.title}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(list(page).getByText(guild,{exact:true})).toBeVisible();
    await expect(list(page).locator('a[href*="#guilds/"]')).toHaveCount(0);
    await list(page).getByLabel('分享類型',{exact:true}).selectOption('game');
    await expect(list(page).getByRole('link',{name:first.title})).toBeVisible();
    await expect(list(page).getByRole('link',{name:initial.title})).toHaveCount(0);
    const more=list(page).getByRole('button',{name:'載入更多',exact:true});
    expect((await more.boundingBox())!.width).toBeLessThan((await list(page).boundingBox())!.width/2);
    await more.click();
    await expect(list(page).getByRole('link',{name:next.title})).toBeVisible();
    await expect(list(page).getByRole('link',{name:first.title})).toHaveCount(1);
    expect(shareReads).toBe(3);expect(labelReads).toBe(1);
    held.release();
    await expect(list(page).getByRole('link',{name:'合成行銷公會',exact:true})).toHaveCount(2);
    await expect(list(page).getByLabel('分享公會',{exact:true}).locator('option[value="guild_marketing"]')).toHaveText('合成行銷公會');
    expect(shareReads).toBe(3);expect(labelReads).toBe(1);
  }finally{held.release();}
});

test('rapid type change ignores an earlier share response while labels are pending',async({page})=>{
  await prepare(page);
  const heldLabels=barrier(),heldOldPage=barrier();
  let labelsReads=0,oldReads=0,newReads=0;
  const old=item('過期分享','link'),fresh=item('目前篩選分享');
  await page.route(directory,async route=>{labelsReads++;await heldLabels.promise;await route.fulfill({json:names('合成行銷公會')}).catch(()=>{});});
  await page.route(shares,async route=>{
    if(new URL(route.request().url()).searchParams.get('type')==='game'){
      newReads++;await route.fulfill({json:{items:[fresh],next_offset:null}});
    }else{oldReads++;await heldOldPage.promise;await route.fulfill({json:{items:[old],next_offset:null}}).catch(()=>{});}
  });
  try{
    await page.goto('/#explore');
    await expect.poll(()=>oldReads).toBe(1);
    await expect.poll(()=>labelsReads).toBe(1);
    await list(page).getByLabel('分享類型',{exact:true}).selectOption('game');
    await expect(list(page).getByRole('link',{name:fresh.title})).toBeVisible();
    expect(newReads).toBe(1);expect(labelsReads).toBe(1);
    heldOldPage.release();heldLabels.release();
    await expect(list(page).getByRole('link',{name:'合成行銷公會',exact:true})).toBeVisible();
    await expect(list(page).getByRole('link',{name:old.title})).toHaveCount(0);
    await expect(list(page).getByRole('link',{name:fresh.title})).toBeVisible();
  }finally{heldOldPage.release();heldLabels.release();}
});
test('an actual list failure remains retryable independently of the stalled guild catalog',async({page})=>{
  await prepare(page);
  const held=barrier();let labelReads=0,shareReads=0;
  const recovered=item('重試取得的分享');
  await page.route(directory,async route=>{labelReads++;await held.promise;await route.fulfill({json:names('合成行銷公會')}).catch(()=>{});});
  await page.route(shares,route=>{
    shareReads++;
    return shareReads===1?route.fulfill({status:503,json:{code:'synthetic_list_failure',detail:'分享暫時無法載入'}})
      :route.fulfill({json:{items:[recovered],next_offset:null}});
  });
  try{
    await page.goto('/#explore');await expect.poll(()=>labelReads).toBe(1);
    const retry=list(page).getByRole('button',{name:'重新載入分享',exact:true});
    await expect(list(page).getByRole('alert')).toBeVisible();await expect(retry).toBeEnabled();
    await retry.click();
    await expect(list(page).getByRole('link',{name:recovered.title})).toBeVisible();
    await expect(list(page).getByRole('alert')).toHaveCount(0);
    expect(shareReads).toBe(2);expect(labelReads).toBe(1);
    held.release();
    await expect(list(page).getByRole('link',{name:'合成行銷公會',exact:true})).toBeVisible();
    expect(shareReads).toBe(2);
  }finally{held.release();}
});

test('a pending label reply from the previous login cannot replace the current labels',async({page})=>{
  await prepare(page);
  const held=barrier();let old=true,oldReads=0,newReads=0;
  const oldItem=item('原登入分享'),newItem=item('新登入分享');
  await page.route(directory,async route=>{
    if(old){oldReads++;await held.promise;await route.fulfill({json:names('舊登入名稱')}).catch(()=>{});}
    else {newReads++;await route.fulfill({json:names('新登入名稱')});}
  });
  await page.route(shares,route=>route.fulfill({json:{items:[old?oldItem:newItem],next_offset:null}}));
  try{
    await page.goto('/#explore');await expect.poll(()=>oldReads).toBe(1);
    await expect(list(page).getByRole('link',{name:oldItem.title})).toBeVisible();
    await signOut(page);await expect(page.getByLabel('電子郵件',{exact:true})).toBeVisible();
    old=false;await logIn(page,1);await page.goto('/#explore');
    await expect(list(page).getByRole('link',{name:newItem.title})).toBeVisible();
    await expect(list(page).getByRole('link',{name:'新登入名稱',exact:true})).toBeVisible();
    held.release();await page.waitForLoadState('networkidle');
    await expect(list(page).getByRole('link',{name:'新登入名稱',exact:true})).toBeVisible();
    await expect(list(page).getByRole('link',{name:'舊登入名稱',exact:true})).toHaveCount(0);
    await expect(list(page).getByRole('link',{name:oldItem.title})).toHaveCount(0);
    expect(newReads).toBe(1);
  }finally{held.release();}
});
