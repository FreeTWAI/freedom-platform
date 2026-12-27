import {test,expect,type Page} from './fixtures.js';

const id='anti-gambling-trader-tw';
const card=(page:Page)=>page.locator(`article.skill-library-book[data-book-id="${id}"]`);
const trigger=(page:Page)=>card(page).getByRole('button',{name:'閱讀技能書',exact:true});
const dialog=(page:Page)=>page.locator(`dialog.skill-intro-dialog[data-book-id="${id}"][open]`);
const notes=(page:Page)=>dialog(page).locator('.skill-intro-usage-notes');
async function prepare(page:Page){
  await page.route('**/api/v1/me/skill-books',route=>route.fulfill({json:{items:[]}}));
  await page.route('**/api/v1/skill-submissions/published',route=>route.fulfill({json:{items:[]}}));
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();await expect(page.locator('.home-timeline')).toBeVisible();
  await page.goto('/#explore/resources');await expect(trigger(page)).toBeVisible();
}

test('book reading starts immediately without fetching untouched notes-only data',async({page})=>{
  let claimReads=0,illustrationReads=0;
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path===`/api/v1/me/skill-books/${id}/author-claim`)claimReads++;
    if(path===`/api/v1/skills/${id}/share-content`)illustrationReads++;
  });
  await prepare(page);
  await trigger(page).click();
  await expect(dialog(page).getByRole('button',{name:'開始用',exact:true})).toBeVisible();
  await expect(notes(page)).not.toHaveAttribute('open');
  await page.waitForLoadState('networkidle');
  expect(claimReads).toBe(0);expect(illustrationReads).toBe(0);
  await notes(page).locator(':scope > summary').click();
  await expect(notes(page).getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();
  await expect(notes(page).getByRole('heading',{name:'認領這件原作',exact:true})).toBeVisible();
  await expect.poll(()=>claimReads).toBe(1);await expect.poll(()=>illustrationReads).toBe(1);
  await notes(page).locator(':scope > summary').click();await notes(page).locator(':scope > summary').click();
  await expect(notes(page).getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();expect(claimReads).toBe(1);
  await page.keyboard.press('Escape');await expect(dialog(page)).toHaveCount(0);await expect(trigger(page)).toBeFocused();
});

test('slow optional note data does not block reading, and an old book cannot replace another book’s notes',async({page})=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
  let oldReads=0;
  await page.route(`**/api/v1/skills/${id}/share-content`,async route=>{
    oldReads++;const response=await route.fetch();await held;
    await route.fulfill({response}).catch(()=>{});
  });
  try{
    await prepare(page);await trigger(page).click();
    await expect(dialog(page).getByRole('button',{name:'開始用',exact:true})).toBeVisible();
    expect(oldReads).toBe(0);
    await notes(page).locator(':scope > summary').click();await expect.poll(()=>oldReads).toBe(1);
    await expect(notes(page).getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();
    await page.keyboard.press('Escape');await expect(dialog(page)).toHaveCount(0);await expect(trigger(page)).toBeFocused();
    const secondId='training-system';
    const second=page.getByRole('region',{name:'社群技能書',exact:true}).locator(`article.skill-library-book[data-book-id="${secondId}"]`);
    await expect(second).toHaveAttribute('data-book-id',secondId);
    await expect(second).not.toHaveAttribute('data-book-id',id);
    const nextTrigger=second.getByRole('button',{name:'閱讀技能書',exact:true});await nextTrigger.click();
    const nextDialog=page.locator(`dialog.skill-intro-dialog[data-book-id="${secondId}"][open]`);
    await expect(nextDialog.getByRole('button',{name:'開始用',exact:true})).toBeVisible();
    await nextDialog.locator('.skill-intro-usage-notes > summary').click();
    await expect(nextDialog.getByRole('heading',{name:'一起開發',exact:true})).toBeVisible();
    release();await page.waitForLoadState('networkidle');
    await expect(nextDialog).toBeVisible();await expect(dialog(page)).toHaveCount(0);
    await expect(nextDialog.getByRole('link',{name:'完整頁面 ↗',exact:true})).toHaveAttribute('href',`/development/skills/${secondId}`);
    await page.keyboard.press('Escape');await expect(nextTrigger).toBeFocused();
  }finally{release();}
});
