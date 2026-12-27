import {test, expect, type Page} from './fixtures';
import {expectDestination, findFeature, loginToHome, closeChat, enablePrivateAiViews} from './navigation';

const trigger = (page: Page) => page.getByRole('button', {name:'找功能', exact:true});
const finder = (page: Page) => page.getByRole('dialog', {name:'找功能', exact:true});

for (const width of [320, 1280]) {
  test(`two clicks to a guild tool without intermediate pages at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:660});
    await loginToHome(page);
    const before = page.url();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(trigger(page)).toBeInViewport();
    const size = (await trigger(page).boundingBox())!;
    expect(Math.min(size.width,size.height)).toBeGreaterThanOrEqual(44);
    await findFeature(page,'社群任務');
    await expect(page).toHaveURL(/#guilds\/guild_ai_project\/tools\/work\/discovery$/);
    await expect(page.getByLabel('工作檢視')).toHaveValue('discovery');
    await page.goBack();
    await expect(page).toHaveURL(before);
    await expect(page.locator('.home-timeline')).toBeVisible();
    await findFeature(page,'書籤與追蹤','收藏');
    await expect(page).toHaveURL(/#me\/saved$/);
    await expect(page.getByLabel('我的檢視')).toHaveValue('#me/saved');
    await findFeature(page,'我的訊息');
    await expect(page.locator('#floating-message-panel')).toBeVisible();
    await closeChat(page);
    await expect(page).toHaveURL(/#me\/saved$/);
  });

  test(`browse all entries, keyboard search and cancel at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:568});
    await enablePrivateAiViews(page);
    await loginToHome(page);
    await page.keyboard.press('Control+k');
    const dialog = finder(page);
    const field = dialog.getByRole('searchbox');
    await expect(field).toBeFocused();
    for (const theme of ['light','dark','versefolk']) {
      await page.evaluate(value => document.documentElement.dataset.theme = value, theme);
      const bounds = await dialog.evaluate(el => {
        const buttons = Array.from(el.querySelectorAll('button'));
        return {
          fits: el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
          targets: buttons.every(button => button.offsetHeight >= 44 && button.scrollWidth <= button.clientWidth),
        };
      });
      expect(bounds).toEqual({fits:true,targets:true});
    }
    await expect(dialog.getByRole('button',{name:'模型設定'})).toBeVisible();
    await field.fill('完全沒有這個功能 xyz');
    await expect(dialog.getByRole('status')).toContainText('0');
    await field.fill('ＧｉｔＨｕｂ   連結');
    await field.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    await expect(dialog).toBeVisible();
    await field.press('ArrowDown');
    await expect(dialog.getByRole('button',{name:'連結 GitHub 與其他工具'})).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger(page)).toBeFocused();
    await trigger(page).click();
    await expect(field).toHaveValue('');
    await field.fill('我的內容');
    await field.press('Enter');
    await expect(page).toHaveURL(/#me$/);
    await expect(page.getByRole('heading',{name:'我的內容',exact:true})).toBeVisible();
  });
}

test('disabled capabilities stay absent, even when searching for an alias', async ({page}) => {
  await page.route('**/api/v1/site', async route => {
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),community_search_enabled:false,
      community_relations_enabled:false,private_ai_enabled:false,personal_content_enabled:false,guild_launchpad_enabled:false}});
  });
  await loginToHome(page);
  await trigger(page).click();
  for (const name of ['公會管理','搜尋社群內容','書籤與追蹤','私人 AI 工作室','模型設定','裝置連線','供貨商品管理','我的商店']) {
    await expect(finder(page).getByRole('button',{name,exact:true})).toHaveCount(0);
  }
  await finder(page).getByRole('searchbox').fill('我的內容');
  await expect(finder(page).getByRole('status')).toContainText('0');
});

test('draft protection applies to shortcuts and to opening an editor', async ({page}) => {
  await loginToHome(page);
  await findFeature(page,'社群活動');
  await page.getByRole('button',{name:'辦活動',exact:true}).click();
  const title = page.getByLabel('活動名稱',{exact:true});
  await title.fill('尚未發布的活動');
  let prompts = 0;
  page.on('dialog',async dialog => {prompts++; await dialog.dismiss();});
  for (const name of ['社群任務','分享作品']) {
    await findFeature(page,name);
    await expect(title).toHaveValue('尚未發布的活動');
    await expect(page).toHaveURL(/#explore\/events$/);
  }
  expect(prompts).toBe(2);
});

test('direct creation actions open the actual controls without submitting', async ({page}) => {
  await loginToHome(page);
  const writes: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && !/^\/api\/v1\/social-posts\/[^/]+\/read$/.test(path)) writes.push(path);
  });
  await findFeature(page,'發文');
  await expect(page.getByRole('dialog').getByRole('textbox').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await findFeature(page,'分享作品');
  await expect(page.getByLabel('作品標題',{exact:true})).toBeFocused();
  await findFeature(page,'開源投稿');
  await expect(page.getByLabel('GitHub 專案網址',{exact:true})).toBeFocused();
  await findFeature(page,'上傳商品成果');
  await expect(page.getByLabel('上傳成果檔',{exact:true})).toBeFocused();
  await findFeature(page,'準備商品');
  await expect(page.getByRole('button',{name:'下載開店包',exact:true})).toBeFocused();
  expect(writes).toEqual([]);
});

test('account shortcuts open the right editor directly and retain drafts through Back', async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await loginToHome(page);
  await findFeature(page,'我的名片');
  const nickname = page.getByLabel('社群顯示名稱',{exact:true});
  await nickname.fill('保留尚未儲存的暱稱');
  for (const [label, view] of [
    ['更換頭像','avatar'], ['個人網站與社群連結','socialLinks'], ['公開個人頁','page'],
    ['分享名片設定','cardSharing'], ['誰能看到我','privacy'], ['帳號與安全','security'],
    ['更換登入信箱','loginEmail'], ['兩步驟驗證','twoFactor'], ['連結 GitHub 與其他工具','connections'],
  ]) {
    await test.step(label, async () => {
      await findFeature(page, label);
      const summary = page.locator(`[data-settings-view="${view}"] > summary`);
      await expect(summary).toBeVisible();
      await expect(summary).toBeFocused();
      await expect(page.locator('.account-settings-section[open]')).toHaveCount(1);
    });
  }
  await page.goBack();
  await expect(page.locator('[data-settings-view="twoFactor"] > summary')).toBeVisible();
  await findFeature(page,'我的名片');
  await expect(nickname).toBeVisible();
  await expect(nickname).toHaveValue('保留尚未儲存的暱稱');
});

// Deliberately independent of the finder registry. A wrong button binding must fail this journey.
const paths = {
  '公會與工作': [
    ['職業公會','guilds'], ['任務協作','workbench'], ['小隊集合','squads'], ['一起開發','cocreation'],
    ['合作紀錄','engagement'], ['我的定位','positioning'], ['新手村任務','newbie-village'], ['測試員地圖','tester-map'],
  ],
  '社群與個人': [
    ['我的好友','friends'], ['工坊夥伴','members'], ['搜尋社群內容','community-search'], ['技能書架','skills'],
    ['作品與合作','showcase'], ['社群活動','events'], ['活動集錦','highlights'], ['社員服務','services'],
    ['自由工坊社群','community'], ['社群入口總覽','community-hub'], ['我的個人空間','profile'],
    ['入門指南','todos'], ['業務空間','business'], ['我的貢獻','promotion'], ['推廣排行榜','promotion?view=rankings'], ['會員首頁','home'],
  ],
  '商店與工具': [
    ['購買與預留紀錄','reservations'], ['我的商店','stores'], ['供貨商品管理','stores/supply'],
    ['AI 整理供貨商品','supplier'], ['AI 製作銷售網站','retail'], ['行銷工作室','marketing'],
    ['虛擬導購工作台','virtual-commerce'], ['我的 Agent','automation/agent'], ['工具連線','automation/connections'],
    ['AR 圖案互動','ar'], ['遊戲大廳','guilds/guild_games/tools/arcade'],
  ],
};
for (const [group, routes] of Object.entries(paths)) test(`two-step mobile destinations • ${group}`,async ({page}) => {
  await page.setViewportSize({width:390,height:740});
  await loginToHome(page);
  for (const [label, path] of routes) {
    await test.step(label, async () => {
      await findFeature(page,label);
      await expectDestination(page,path);
      await expect(page.locator('#main-content')).toBeVisible();
      await expect(page.getByRole('button',{name:'重新載入頁面',exact:true})).toHaveCount(0);
    });
  }
});

test('reselecting open source submission focuses the current step without clearing the draft', async ({page}) => {
  await loginToHome(page);
  await findFeature(page, '開源投稿');
  const url = 'https://github.com/example/project';
  const field = page.getByLabel('GitHub 專案網址',{exact:true});
  await field.fill(url);
  await page.getByRole('button',{name:'下一步',exact:true}).click();
  const choice = page.getByRole('heading',{name:'選擇填寫方式'});
  await expect(choice).toBeVisible();
  await findFeature(page, '開源投稿');
  await expect(choice).toBeFocused();
  await expect(page.getByText('正在開啟分享開源資源…')).toHaveCount(0);
  await page.getByRole('button',{name:'修改網址'}).click();
  await expect(field).toHaveValue(url);
});

test('share creation failure stays with its attempt after Back', async ({page}) => {
  await loginToHome(page);
  await page.route('**/api/v1/showcases?*',route => route.fulfill({status:503,json:{code:'unavailable'}}));
  await findFeature(page,'分享作品');
  const warning = page.getByText('分享入口暫時無法載入，請使用頁面的重新載入。');
  await expect(warning).toBeVisible();
  await findFeature(page,'帳號與安全');
  await expect(page.locator('[data-settings-view="security"] > summary')).toBeFocused();
  await page.unroute('**/api/v1/showcases?*');
  await page.goBack();
  await expect(page.locator('[data-guide-anchor="showcase:create"]')).toBeEnabled();
  await expect(warning).toHaveCount(0);
});

test('reselecting settings reveals the requested editor again without another history entry', async ({page}) => {
  await loginToHome(page);
  await findFeature(page,'兩步驟驗證');
  const summary = page.locator('[data-settings-view="twoFactor"] > summary');
  await expect(summary).toBeFocused();
  await summary.click();
  await findFeature(page,'兩步驟驗證');
  await expect(summary).toBeFocused();
  await expect(summary.locator('..')).toHaveJSProperty('open',true);
  await page.locator('[data-settings-section="profile"] > summary').click();
  await findFeature(page,'兩步驟驗證');
  await expect(summary).toBeFocused();
  await page.goBack();
  await expect(trigger(page)).toBeVisible();
  await expect(page.locator('.account-settings')).toHaveCount(0);
});

test('late notification settings reveal once when site flags arrive', async ({page}) => {
  await loginToHome(page);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/site', async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({response,json:{...await response.json(),notification_preferences_enabled:true}});
  });
  await page.goto('/?late#me/settings?view=notifications');
  await expect(page.locator('[data-settings-view="security"][open]')).toBeVisible();
  const disclosure = page.locator('[data-settings-view="notifications"]');
  await expect(disclosure).toHaveCount(0);
  release();
  await expect(disclosure.locator('summary').first()).toBeFocused();
  await expect(disclosure).toHaveJSProperty('open',true);
  await disclosure.locator('summary').first().click();
  await expect(disclosure).toHaveJSProperty('open',false);
});

test('passwordless account shortcuts focus setup without requesting email', async ({page}) => {
  await loginToHome(page);
  await page.route('**/api/v1/me/account',async route => {
    const response = await route.fetch();
    await route.fulfill({response,json:{...await response.json(),has_password:false}});
  });
  let sends = 0;
  await page.route('**/api/v1/auth/reset/request',route => { sends++; return route.fulfill({json:{}}); });
  for (const label of ['兩步驟驗證','更換登入信箱']) {
    await findFeature(page,label);
    await expect(page.getByRole('heading',{name:'設定工坊密碼'})).toBeFocused();
    await expect(page.getByRole('button',{name:'寄送設定密碼連結'})).toBeEnabled();
  }
  expect(sends).toBe(0);
});

test('social link draft protects both finder navigation and Back', async ({page}) => {
  await loginToHome(page);
  await findFeature(page,'個人網站與社群連結');
  await page.getByRole('button',{name:'＋ 新增連結'}).click();
  const form = page.getByRole('form',{name:'新增社群連結'});
  const url = form.getByLabel('連結網址',{exact:true});
  await form.getByLabel('連結名稱',{exact:true}).fill('未儲存網站');
  await url.fill('https://example.org/');
  let prompts = 0;
  page.on('dialog',async dialog => { prompts++; await dialog.dismiss(); });
  await findFeature(page,'開源投稿');
  expect(prompts).toBe(1);
  await expect(url).toHaveValue('https://example.org/');
  await page.goBack();
  await expect.poll(() => prompts).toBe(2);
  await expect(page).toHaveURL(/#me\/settings\?view=socialLinks$/);
  await expect(url).toHaveValue('https://example.org/');
  await form.getByRole('button',{name:'取消'}).click();
  await findFeature(page,'開源投稿');
  await expect(page.getByLabel('GitHub 專案網址')).toBeFocused();
  expect(prompts).toBe(2);
});

test('finder indexes visible session tools without loading a frame until selection', async ({page}) => {
  const guild = 'guild_ai_project';
  const tool = {id:'extra',guild_key:guild,tool_id:'extra',title:'專案加值工具',revision:1,state:'enabled',
    entry_url:'https://freetwai.github.io/finder-fixture/',profile:'sandboxed',scopes:['context:read'],permissions:[]};
  let reads = 0, frames = 0;
  await page.route('**/api/v1/guilds/guild_ai_project/tools', route => {
    reads++;
    return route.fulfill({json:{items:[tool,{...tool,tool_id:'off',title:'停用工具',state:'disabled'},
      {...tool,tool_id:'draft',title:'草稿工具',draft_expires_at:'2099-01-01'}]}});
  });
  await page.route(tool.entry_url, route => { frames++; return route.fulfill({contentType:'text/html',body:'ready'}); });
  await loginToHome(page);
  await findFeature(page,'社群任務');
  await expect(page.getByRole('button',{name:'工具列表'})).toBeVisible();
  await expect.poll(() => reads).toBe(1);
  await findFeature(page,'會員首頁');
  await trigger(page).click();
  await finder(page).getByRole('searchbox').fill('工具');
  await expect(finder(page).getByRole('button',{name:/停用工具|草稿工具/})).toHaveCount(0);
  const extra = finder(page).getByRole('button',{name:tool.title,exact:true});
  await expect(extra).toBeVisible();
  expect([reads,frames]).toEqual([1,0]);
  await extra.click();
  await expect(page).toHaveURL(/#guilds\/guild_ai_project\/tools\/extra$/);
  await expect(page.frameLocator('iframe[title="專案加值工具"]').locator('body')).toHaveText('ready');
});

test('rankings shortcut reveals the standings separately from credit', async ({page}) => {
  await loginToHome(page);
  await findFeature(page,'推廣排行榜');
  const standings = page.locator('.promotion-boards');
  await expect(standings).toBeVisible();
  await expect(standings).toBeFocused();
  await expect(page).toHaveURL(/#me\/credit\?view=rankings$/);
  await findFeature(page,'我的貢獻');
  await expect(page).toHaveURL(/#me\/credit$/);
  await expect(page.getByRole('heading',{name:'我的貢獻',exact:true}).first()).toBeVisible();
});
