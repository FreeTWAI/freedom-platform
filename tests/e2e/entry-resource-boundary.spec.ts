import {test,expect,type Route} from './fixtures.js';
import {openLoginMore} from './navigation.js';

const introChunk=/\/assets\/SkillBookIntro-[^/]+\.js$/;
const previewApi='**/api/v1/community/preview';
for(const mode of ['delayed','failed'] as const)test(`guest skill preview ${mode} chunk leaves login and public resource access usable`,async({page,context})=>{
  await page.setViewportSize({width:390,height:844});
  let reads=0,chunkReads=0;let held:Route|undefined;
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/v1/community/preview')reads++;});
  await page.route(introChunk,route=>{
    chunkReads++;
    if(mode==='failed')return route.abort('failed');
    held=route;
  });
  try{
    await page.goto('/');
    const email=page.getByLabel('電子郵件',{exact:true});
    await expect(email).toBeVisible();await email.fill('guest-boundary@example.test');
    await openLoginMore(page);
    const resources=page.locator('.entry-resources'),toggle=resources.locator(':scope > details > summary');
    expect(reads).toBe(0);expect(chunkReads).toBe(0);
    const response=page.waitForResponse(previewApi);
    await toggle.click();
    const bookList=(await (await response).json()).skill_books as {id?:string;book_id?:string;title:string}[];
    await expect.poll(()=>chunkReads).toBe(1);
    await expect(resources.locator('article > strong')).toHaveText(bookList.map(book=>book.title));
    await expect(email).toBeEditable();await expect(email).toHaveValue('guest-boundary@example.test');
    await expect(page.getByRole('button',{name:'登入',exact:true})).toBeEnabled();
    await email.fill('guest-updated@example.test');
    if(mode==='delayed'){
      await expect(resources.locator('.entry-resource-list')).toHaveAttribute('aria-busy','true');
      await toggle.click();await expect(resources.locator('article')).toHaveCount(0);
      const nextResponse=page.waitForResponse(previewApi);
      await toggle.click();await nextResponse;
      await expect(resources.locator('article > strong')).toHaveCount(3);
      expect(held).toBeDefined();await held!.continue();held=undefined;
      const preview=resources.getByRole('button',{name:'免費預覽',exact:true}).first();
      await expect(preview).toBeVisible();await preview.focus();await page.keyboard.press('Enter');
      const dialog=page.getByRole('dialog',{name:bookList[0].title,exact:true});
      await expect(dialog).toBeVisible();await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();await expect(preview).toBeFocused();
      expect(reads).toBe(2);expect(chunkReads).toBe(1);
    }else{
      await expect(resources.getByRole('alert')).toHaveText('資源暫時無法載入。');
      const fallback=resources.getByRole('link',{name:'免費預覽',exact:true}).first();
      await expect(fallback).toHaveAttribute('href',`/development/skills/${encodeURIComponent((bookList[0].id??bookList[0].book_id)!)}`);
      const popupPromise=context.waitForEvent('page');
      await fallback.click();const popup=await popupPromise;
      await expect(popup.getByRole('heading',{name:bookList[0].title,exact:true}).first()).toBeVisible();
      await popup.close();
      expect(reads).toBe(1);
    }
    await expect(email).toHaveValue('guest-updated@example.test');
  }finally{if(held)await held.abort().catch(()=>{});await page.unrouteAll({behavior:'wait'});}
});
