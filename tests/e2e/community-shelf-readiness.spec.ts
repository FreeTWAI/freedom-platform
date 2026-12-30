import { test, expect, type Page } from './fixtures.js';
import { communityCatalog } from '../../modules/community/catalog.js';
import { navigate, signOut } from './navigation.js';

const communityBooks=communityCatalog.skill_books.filter(book=>!book.official_guild_keys?.length).length;
function shelfStatus(submissions:number){
  const total=communityBooks+submissions;
  return `顯示 ${total} / ${total} 個社群原作資源`;
}

const id='11111111-1111-4111-8111-111111111111';
const title='獨立公開技能書測試';
const repo='https://github.com/example/independent-skill';
const item={submission_id:id,title,description:'可以先閱讀的公開技能書。',repository_url:repo,relationship:'curator',relationship_verification:'self_declared',official:false,project_id:'22222222-2222-4222-8222-222222222222',public_path:`/development/submissions/${id}`,cover_url:'/art/community-skills/default.webp',illustration_url:null,source:{repository_full_name:'example/independent-skill',repository_url:repo,commit_sha:'a'.repeat(40),license_spdx:'MIT',license_evidence_url:null,is_fork:false,archived:false},published_at:'2026-09-29T10:00:00.000Z'};

async function login(page:Page){
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.locator('.shell')).toBeVisible();
  await page.route('**/api/v1/me/skill-books',route=>route.fulfill({json:{items:[]}}));
}

test('published submission is readable before the catalog, and stays open when catalog books append',async({page})=>{
  await login(page);
  let release!:()=>void, held=false;
  const barrier=new Promise<void>(resolve=>{release=resolve;});
  await page.route(url=>url.pathname==='/api/v1/community/cards',async route=>{
    const response=await route.fetch();held=true;await barrier;await route.fulfill({response});
  });
  await page.route('**/api/v1/skill-submissions/published',route=>route.fulfill({json:{items:[item]}}));
  await page.route(`**/api/v1/skill-submissions/${id}`,route=>route.fulfill({json:{...item,use_notes:'合成使用說明',demo_url:null}}));
  try{
    await navigate(page,'技能書架');
    const shelf=page.locator('.community-skill-library');
    await expect.poll(()=>held).toBe(true);
    const card=shelf.locator(`article[data-submission-id="${id}"]`);
    await expect(card).toBeVisible({timeout:4000});
    await expect(shelf.getByRole('status')).toContainText('其餘資源仍在載入');
    await expect(shelf.locator('article[data-book-id]')).toHaveCount(0);
    await shelf.getByLabel('搜尋社群技能書').fill('不存在的關鍵字');
    await expect(shelf.getByRole('status')).toContainText('其餘資源仍在載入');
    await expect(shelf.getByText('沒有符合的社群技能書。',{exact:false})).toHaveCount(0);
    await shelf.getByRole('button',{name:'清除篩選'}).click();
    const trigger=card.getByRole('button',{name:'閱讀技能書',exact:true});
    await trigger.click();
    const dialog=page.getByRole('dialog',{name:title,exact:true});
    await expect(dialog).toContainText('合成使用說明');
    await expect(dialog.getByRole('button',{name:'關閉技能書介紹'})).toBeFocused();
    release();
    await expect(shelf.locator('.skill-library-count')).toHaveText(shelfStatus(1));
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button',{name:'關閉技能書介紹'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(shelf.locator('article.skill-library-book').first()).toHaveAttribute('data-submission-id',id);
    await expect(shelf.locator('article[data-book-id="supplier-client"]')).toHaveCount(0);
    await expect(shelf.locator('article.skill-library-book')).toHaveCount(20);
    await shelf.getByRole('button',{name:'更多',exact:true}).click();
    await expect(shelf.locator('article.skill-library-book')).toHaveCount(communityBooks+1);
  }finally{release();}
});

test('catalog-first response waits for published prefix, keeping the existing order and page size',async({page})=>{
  await login(page);
  let release!:()=>void, catalogReady=false;
  const barrier=new Promise<void>(resolve=>{release=resolve;});
  await page.route(url=>url.pathname==='/api/v1/community/cards',async route=>{
    const response=await route.fetch();await route.fulfill({response});catalogReady=true;
  });
  await page.route('**/api/v1/skill-submissions/published',async route=>{await barrier;await route.fulfill({json:{items:[item]}});});
  try{
    await navigate(page,'技能書架');
    const shelf=page.locator('.community-skill-library');
    await expect.poll(()=>catalogReady).toBe(true);
    await expect(shelf.getByRole('status')).toHaveText('正在載入社群技能書…');
    await expect(shelf.locator('article.skill-library-book')).toHaveCount(0);
    release();
    await expect(shelf.getByRole('status')).toHaveText(shelfStatus(1));
    await expect(shelf.locator('article.skill-library-book').first()).toHaveAttribute('data-submission-id',id);
    await expect(shelf.locator('article.skill-library-book')).toHaveCount(20);
  }finally{release();}
});

test('discovery holds only catalog classification and does not reset expanded published results',async({page})=>{
  await login(page);
  let release!:()=>void, held=false;
  const barrier=new Promise<void>(resolve=>{release=resolve;});
  const items=Array.from({length:21},(_,index)=>({...item,submission_id:`11111111-1111-4111-8111-${String(index).padStart(12,'0')}`,title:`公開技能書 ${index}`,source:{...item.source,repository_full_name:`example/skill-${index}`,repository_url:`https://github.com/example/skill-${index}`}}));
  await page.route('**/api/v1/skills/discovery',async route=>{const response=await route.fetch();held=true;await barrier;await route.fulfill({response});});
  await page.route('**/api/v1/skill-submissions/published',route=>route.fulfill({json:{items}}));
  try{
    await navigate(page,'技能書架');
    const shelf=page.locator('.community-skill-library'), cards=shelf.locator('article.skill-library-book');
    await expect.poll(()=>held).toBe(true);
    await expect(cards).toHaveCount(20);
    await expect(shelf.getByRole('status')).toContainText('其餘資源仍在載入');
    await expect(shelf.locator('article[data-book-id]')).toHaveCount(0);
    await shelf.getByRole('button',{name:'更多',exact:true}).click();
    await expect(cards).toHaveCount(21);
    release();
    await expect(shelf.getByRole('status')).toHaveText(shelfStatus(items.length));
    await expect(cards).toHaveCount(40);
    await expect(cards.nth(20)).toHaveAttribute('data-submission-id',items[20].submission_id);
    await expect(shelf.locator('article[data-book-id="supplier-client"]')).toHaveCount(0);
  }finally{release();}
});

test('a failed catalog response leaves published work readable and a retry fills the shelf',async({page})=>{
  await login(page);
  let catalogReads=0;
  await page.route(url=>url.pathname==='/api/v1/community/cards',async route=>{
    if(++catalogReads===1)await route.fulfill({status:503,json:{error:'unavailable'}});
    else await route.continue();
  });
  await page.route('**/api/v1/skill-submissions/published',route=>route.fulfill({json:{items:[item]}}));
  await navigate(page,'技能書架');
  const shelf=page.locator('.community-skill-library');
  await expect(shelf.locator(`article[data-submission-id="${id}"]`)).toBeVisible();
  await expect(shelf.getByRole('alert')).toContainText('部分社群技能書暫時無法載入');
  await expect(shelf.getByRole('status')).toHaveText('顯示 1 / 1 個社群原作資源');
  await shelf.getByRole('button',{name:'重新載入社群技能書'}).click();
  await expect(shelf.getByRole('status')).toHaveText(shelfStatus(1));
  await expect(shelf.getByRole('alert')).toHaveCount(0);
  expect(catalogReads).toBe(2);
});

test('a late previous-session published response cannot populate the next member shelf',async({page})=>{
  await login(page);
  let release!:()=>void, reads=0, previousCompleted=false;
  const barrier=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/v1/skill-submissions/published',async route=>{
    if(++reads===1){
      await barrier;
      try{await route.fulfill({json:{items:[item]}});}catch{/* The browser may have already aborted the previous-session read. */}
      finally{previousCompleted=true;}
    }else await route.fulfill({json:{items:[]}});
  });
  try{
    await navigate(page,'技能書架');
    await expect.poll(()=>reads).toBe(1);
    await signOut(page);
    await page.getByLabel('電子郵件',{exact:true}).fill('reviewer@local.test');
    await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
    await page.getByRole('button',{name:'登入',exact:true}).click();
    await expect(page.locator('.shell')).toBeVisible();
    await navigate(page,'技能書架');
    const shelf=page.locator('.community-skill-library');
    await expect(shelf.getByRole('status')).toHaveText(shelfStatus(0));
    release();
    await expect.poll(()=>previousCompleted).toBe(true);
    await expect(shelf.getByRole('status')).toHaveText(shelfStatus(0));
    await expect(shelf.locator(`article[data-submission-id="${id}"]`)).toHaveCount(0);
  }finally{release();}
});
