// Check the cold guest, sign-in, returning member and failed member import journeys.
import type {Page} from '@playwright/test';
import {test} from './discovery-fixture.js';
import {expect} from './fixtures.js';
import {DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';

test.use({discoveryOn:true});
const memberChunk=/\/assets\/App-[^/]+\.js$/;

async function submitLogin(page:Page){
  await page.locator('.wall-auth button').first().click();
  await page.getByLabel('電子郵件',{exact:true}).fill(DEMO_USERS[0].email);
  await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);
  await page.locator('#wall-login [type=submit]').click();
}

test('only a member needs the workspace and each cold start reads the session once',async({page})=>{
  const paths:string[]=[];
  page.on('request',request=>paths.push(new URL(request.url()).pathname));
  const sessions=()=>paths.filter(path=>path==='/api/v1/session/optional');
  await page.goto('/');
  await expect(page.locator('.guest-wall .wall-item').first()).toBeVisible();
  expect(paths.filter(path=>memberChunk.test(path))).toHaveLength(0);
  expect(sessions()).toHaveLength(1);
  await submitLogin(page);
  await expect(page.locator('.workspace-topbar')).toBeVisible();
  expect(paths.some(path=>memberChunk.test(path))).toBe(true);
  paths.length=0;
  await page.reload();
  await expect(page.locator('.workspace-topbar')).toBeVisible();
  expect(sessions()).toHaveLength(1);
});

test('a broken member import offers a reload that recovers the workspace',async({page})=>{
  await page.route(memberChunk,route=>route.abort());
  await page.goto('/');
  await submitLogin(page);
  const reload=page.getByRole('button',{name:'重新載入頁面'});
  await expect(reload).toBeVisible();
  await page.unroute(memberChunk);
  await reload.click();
  await expect(page.locator('.workspace-topbar')).toBeVisible();
});

test('typing in the sign-in form starts the member code before the form is sent',async({page})=>{
  const requests:string[]=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(memberChunk.test(path))requests.push('member');
    if(path==='/api/v1/auth/login')requests.push('login');
  });
  await page.goto('/');
  await page.locator('.wall-auth button').first().click();
  const email=page.getByLabel('電子郵件',{exact:true});
  await email.hover();
  await email.focus();
  expect(requests).toEqual([]);
  await email.pressSequentially('a');
  await expect.poll(()=>requests).toEqual(['member']);
  await email.fill(DEMO_USERS[0].email);
  await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);
  await page.locator('#wall-login [type=submit]').click();
  await expect(page.locator('.workspace-topbar')).toBeVisible();
  expect(requests).toEqual(['member','login']);
});

test('a failed import while typing stays silent until sign-in succeeds',async({page})=>{
  await page.route(memberChunk,route=>route.abort());
  await page.goto('/');
  await page.locator('.wall-auth button').first().click();
  const failed=page.waitForEvent('requestfailed',request=>memberChunk.test(request.url()));
  await page.getByLabel('電子郵件',{exact:true}).fill(DEMO_USERS[0].email);
  await failed;
  const reload=page.getByRole('button',{name:'重新載入頁面'});
  await page.getByLabel('密碼',{exact:true}).fill(DEMO_PASSWORD);
  await expect(reload).toHaveCount(0);
  const login=page.waitForResponse('**/api/v1/auth/login');
  await page.locator('#wall-login [type=submit]').click();
  expect((await login).ok()).toBe(true);
  await expect(reload).toBeVisible();
  await page.unroute(memberChunk);
  await reload.click();
  await expect(page.locator('.workspace-topbar')).toBeVisible();
});
