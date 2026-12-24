import {test,expect} from './fixtures.js';
import {navigate} from './navigation.js';
import {portalHash} from '../../apps/portal-web/src/portal-route.js';

// The marker belongs to the directory's real friend-command recovery UI, not
// to a filename/hash or the tiny generic notice component used by other pages.
const directoryMarker='上一個好友操作結果尚未確認；請重試原操作，不會另送一份邀請。切換搜尋不會取消這次操作。';
for (const entry of ['connections','squads','cocreation'] as const) test(`cold ${entry} does not download member directory UI; directory remains reachable`,async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const scripts:Promise<string>[]=[];
  // Disable the HTTP cache so each direct member-route reload is cold.
  await page.route('**/*',route=>route.continue());
  page.on('response',response=>{if(response.request().resourceType()==='script')scripts.push(response.text());});
  const reached=async()=>{await page.waitForLoadState('networkidle');return (await Promise.all(scripts)).some(js=>js.includes(directoryMarker));};
  await page.goto('/');
  await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');
  await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');
  await page.getByRole('button',{name:'登入',exact:true}).click();
  await expect(page.getByRole('heading',{name:'動態',exact:true})).toBeVisible();
  await page.goto('/'+(entry==='connections'?'#automation/connections':portalHash(entry)));
  await page.waitForLoadState('networkidle');
  scripts.length=0;
  await page.reload();
  if(entry==='connections')await expect(page.getByRole('heading',{name:'連接我的客戶端（讀取）',exact:true})).toBeVisible();
  if(entry==='squads')await expect(page.getByRole('button',{name:'成立一支小隊',exact:true})).toBeVisible();
  if(entry==='cocreation')await expect(page.getByRole('heading',{name:'一起開發',exact:true}).first()).toBeVisible();
  const entryLoaded=await reached();
  await navigate(page,'工坊夥伴');
  await expect(page.getByRole('heading',{name:'找夥伴',exact:true})).toBeVisible();
  expect(await reached(),'actual directory loads its own UI').toBe(true);
  console.log('member-status-boundary',entry,{entryLoaded});
  expect(entryLoaded,'unrelated member directory script not loaded').toBe(false);
});
