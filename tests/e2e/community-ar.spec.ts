import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {test,expect,type Page} from './fixtures.js';
import {installArCaptureDiagnostics,withArCaptureFailureAttachment} from '../fixtures/community-ar/capture-diagnostics.js';
import {createArExperience} from '../../packages/asset-storage/ar-target.js';

const pattern=readFileSync(new URL('../fixtures/community-ar/card.mind',import.meta.url));
const png=readFileSync(new URL('../fixtures/community-ar/card.png',import.meta.url));
const sdkPath=/AR_SDK_URL='([^']+)'/.exec(readFileSync(new URL('../../apps/portal-web/src/modules/community-ar/sdk-location.ts',import.meta.url),'utf8'))![1];
async function login(page:Page){await page.goto('/');await page.getByLabel('電子郵件',{exact:true}).fill('maker@local.test');await page.getByLabel('密碼',{exact:true}).fill('freedom-local-demo');await page.getByRole('button',{name:'登入',exact:true}).click();await expect(page.getByRole('button',{name:'設定',exact:true})).toBeVisible();await page.goto('/#ar');await expect(page.getByRole('heading',{name:'把圖案變成認識你的入口'})).toBeVisible();}
async function publish(page:Page,bytes:Uint8Array,title:string){
  return page.evaluate(async({bytes,title})=>{
    const session=await (await fetch('/api/v1/session')).json(),headers={'Content-Type':'application/json','X-CSRF-Token':session.csrf_token,'Idempotency-Key':crypto.randomUUID()};
    const existing=await (await fetch('/api/v1/ar/targets')).json();
    for(const target of existing.items.filter((t:{title:string;state:string})=>t.title.startsWith('Synthetic')&&t.state==='published'))await fetch(`/api/v1/ar/targets/${target.target_id}/withdraw`,{method:'POST',headers:{...headers,'Idempotency-Key':crypto.randomUUID(),'If-Match':`"${target.aggregate_version}"`},body:'{}'});
    const create=await fetch('/api/v1/ar/targets',{method:'POST',headers,body:JSON.stringify({kind:'custom',title})});if(create.status!==201)throw new Error('AR fixture create '+create.status);const target=await create.json();
    const upload=await fetch(`/api/v1/ar/targets/${target.target_id}/pattern`,{method:'PUT',headers:{...headers,'Content-Type':'application/octet-stream','If-Match':'"1"'},body:new Uint8Array(bytes)});if(upload.status!==200)throw new Error('AR fixture upload '+upload.status);const uploaded=await upload.json();
    const result=await fetch(`/api/v1/ar/targets/${target.target_id}/publish`,{method:'POST',headers:{...headers,'If-Match':`"${uploaded.aggregate_version}"`},body:'{}'});if(result.status!==200)throw new Error('AR fixture publish '+result.status);return (await result.json()).share_path as string;
  },{bytes:Array.from(bytes),title});
}
test('AR-UI-01 real compile and editor publication recover a lost response without duplicating a target',async({page,e2eAuthPool})=>{
  test.setTimeout(120000);await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");await login(page);await page.getByRole('button',{name:'製作圖案',exact:true}).click();
  await page.getByLabel('選擇衣服或海報上的圖片').setInputFiles({name:'synthetic-card.png',mimeType:'image/png',buffer:png});
  await expect(page.getByRole('img',{name:'待辨識的完整圖案'})).toBeVisible();await page.getByRole('button',{name:'編譯圖案',exact:true}).click();
  await expect(page.getByRole('button',{name:'用相機試掃',exact:true})).toBeEnabled({timeout:60000});
  await page.getByLabel('自訂文字、特效、圖片或影片').check();await page.getByLabel('要顯示的文字').fill('這是一件會說話的衣服！');await page.getByRole('button',{name:'用相機試掃',exact:true}).click();
  await expect(page.getByRole('button',{name:'開啟相機',exact:true})).toBeEnabled();await page.screenshot({path:test.info().outputPath('ar/local-trial.png'),fullPage:true});
  await page.getByRole('button',{name:'返回',exact:true}).click();await page.getByLabel('圖案名稱',{exact:true}).fill('Synthetic compiled editor');
  await expect(page.getByLabel('要顯示的文字')).toHaveValue('這是一件會說話的衣服！');
  let dropped=false;await page.route('**/api/v1/ar/targets/*/publish',async route=>{if(!dropped){dropped=true;const result=await route.fetch();expect(result.status()).toBe(200);await route.abort('failed');}else await route.continue();});
  await page.getByRole('button',{name:'發布 AR 圖案',exact:true}).click();await expect(page.getByRole('button',{name:'重試原發布',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'重試原發布',exact:true}).click();await expect(page.getByLabel('給朋友的掃描連結',{exact:true})).toBeVisible();
  const target=await page.evaluate(async()=>{const own=await (await fetch('/api/v1/ar/targets')).json();return own.items.filter((item:{title:string})=>item.title==='Synthetic compiled editor');});
  expect(target).toHaveLength(1);expect(target[0].state).toBe('published');
  await page.getByRole('button',{name:'掃描圖案',exact:true}).click();await expect(page.getByText('Synthetic compiled editor',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'我的圖案',exact:true}).click();
  await page.getByRole('link',{name:'開啟試掃',exact:true}).click();await expect(page.getByRole('button',{name:'開啟相機',exact:true})).toBeEnabled();
});
test('AR-UI-02 real tracker acquires positive video and rejects negative video; no injected detection events',async({page})=>{
  test.setTimeout(120000);await login(page);
  for(const name of ['positive','negative'])await page.route(`**/_ar-test/${name}.webm`,route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL(`../fixtures/community-ar/${name}.webm`,import.meta.url))}));
  const result=await page.evaluate(async({sdkPath,packet})=>{
    const {Controller}=await import(sdkPath);const output:Record<string,{found:number;frames:number}>=Object.create(null);
    for(const name of ['positive','negative']){
      const video=document.createElement('video');video.muted=true;video.playsInline=true;video.loop=true;video.src=`/_ar-test/${name}.webm`;await video.play();video.width=video.videoWidth;video.height=video.videoHeight;
      let found=0,frames=0;const controller=new Controller({inputWidth:video.width,inputHeight:video.height,maxTrack:1,warmupTolerance:3,missTolerance:8,onUpdate:(event:{type:string;worldMatrix:unknown})=>{if(event.type==='updateMatrix'&&event.worldMatrix)found++;if(event.type==='processDone')frames++;}});
      controller.addImageTargetsFromBuffer(new Uint8Array(packet).buffer);await controller.dummyRun(video);const running=controller.processVideo(video);
      await new Promise<void>((resolve,reject)=>{const deadline=performance.now()+30000;const timer=setInterval(()=>{if(frames>=60){clearInterval(timer);resolve();}else if(performance.now()>deadline){clearInterval(timer);reject(new Error('real inference produced too few frames'));}},50);});
      controller.stopProcessVideo();controller.dispose();controller.worker.terminate();await Promise.race([running,new Promise(resolve=>setTimeout(resolve,200))]);video.pause();video.src='';output[name]={found,frames};
    }return output;
  },{sdkPath,packet:Array.from(pattern)});
  expect(result.positive.frames).toBeGreaterThanOrEqual(60);expect(result.positive.found).toBeGreaterThan(0);expect(result.negative.frames).toBeGreaterThanOrEqual(60);expect(result.negative.found).toBe(0);
  await page.evaluate(result=>{document.documentElement.dataset.arInference=JSON.stringify(result);},result);
});
test('AR-UI-03 publish own custom content, reopen publicly, recover denied camera and stop a late stream',async({page,e2eAuthPool})=>{
  test.setTimeout(90000);await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);const path=await publish(page,createArExperience(pattern,{version:1,kind:'text',text:'Synthetic public AR text'}),'Synthetic public AR');
  await page.goto(path);await expect(page.getByRole('button',{name:'開啟相機',exact:true})).toBeEnabled();
  await page.evaluate(()=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError');}});});
  await page.getByRole('button',{name:'開啟相機',exact:true}).click();await expect(page.getByRole('alert')).toContainText('相機權限');await expect(page.getByRole('button',{name:'重新開啟',exact:true})).toBeEnabled();
  await page.evaluate(()=>{const state=window as unknown as {resolveAr?: (stream:MediaStream)=>void;stoppedAr?:boolean};Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>new Promise<MediaStream>(resolve=>state.resolveAr=resolve)});});
  await page.getByRole('button',{name:'重新開啟',exact:true}).click();await page.getByRole('button',{name:'取消',exact:true}).click();
  await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const stream=canvas.captureStream(24);(window as any).resolveAr(stream);(window as any).lateArStream=stream;});
  await expect.poll(()=>page.evaluate(()=>(window as any).lateArStream.getTracks().every((track:MediaStreamTrack)=>track.readyState==='ended'))).toBe(true);
  await expect(page.getByText('相機已暫停',{exact:true})).toBeVisible();
});
test('AR-UI-04 narrow/mobile/desktop editor keeps controls reachable with all existing themes',async({page})=>{
  await login(page);await page.getByRole('button',{name:'製作圖案',exact:true}).click();await page.getByLabel('自訂文字、特效、圖片或影片').check();
  for(const theme of ['light','dark','versefolk','guide-dragon','guide-ai-sister'])for(const width of [320,390,1280]){
    await page.evaluate(theme=>{localStorage.setItem('freedom-theme',theme);window.dispatchEvent(new StorageEvent('storage',{key:'freedom-theme',newValue:theme}));},theme);
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    const modes=page.locator('.ar-modes button');for(const button of await modes.all())expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole('button',{name:'特效',exact:true}).click();await page.getByLabel('選擇特效').selectOption('confetti');await expect(page.getByLabel('選擇特效')).toHaveValue('confetti');
    await page.screenshot({path:test.info().outputPath(`ar/editor-${theme}-${width}.png`),fullPage:true});
  }
  await page.getByRole('button',{name:'圖片',exact:true}).click();await page.getByLabel('綁定圖片',{exact:true}).setInputFiles('tests/fixtures/community-ar/card.png');
  await page.locator('.ar-media-preview img').waitFor();
  expect(await page.locator('.ar-media-preview img').evaluate(async element=>{const image=element as HTMLImageElement;await image.decode();return image.naturalWidth;})).toBeGreaterThan(0);
  await page.getByRole('button',{name:'影片',exact:true}).click();await page.getByLabel('綁定影片',{exact:true}).setInputFiles('tests/fixtures/community-ar/positive.webm');
  await page.locator('.ar-media-preview video').waitFor();
  await page.locator('.ar-media-preview video').evaluate(async element=>{const video=element as HTMLVideoElement;video.muted=true;(window as any).arPreviewVideo=video;await video.play();});
  await expect.poll(()=>page.evaluate(()=>(window as any).arPreviewVideo.currentTime)).toBeGreaterThan(0);
  await page.getByRole('button',{name:'文字',exact:true}).click();expect(await page.evaluate(()=>(window as any).arPreviewVideo.paused)).toBe(true);
});
test('AR-UI-05 actual replay camera renders a tracked overlay, captures a photo and lights selected platform logos',async({page,e2eAuthPool},testInfo)=>{
  test.setTimeout(90000);await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");await login(page);
  const path=await publish(page,createArExperience(pattern,{version:1,kind:'effect',text:'Synthetic camera overlay',effect:'sparkle'}),'Synthetic AR camera');
  await page.route('**/_ar-test/positive.webm',route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL('../fixtures/community-ar/positive.webm',import.meta.url))}));
  await page.addInitScript(()=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{const replay=document.createElement('video');replay.src='/_ar-test/positive.webm';replay.loop=true;replay.muted=true;replay.playsInline=true;await replay.play();await new Promise<void>(resolve=>replay.requestVideoFrameCallback(()=>resolve()));(window as any).arReplay=replay;const stream=(replay as HTMLVideoElement&{captureStream:()=>MediaStream}).captureStream();(window as any).arTestStream=stream;return stream;}});});
  await page.addInitScript(installArCaptureDiagnostics);
  await page.goto(path);await expect(page.getByRole('button',{name:'開啟相機',exact:true})).toBeEnabled();await page.getByRole('button',{name:'開啟相機',exact:true}).click();
  // Observe both in one browser turn: replay tracking can disappear between reads.
  await expect.poll(()=>page.evaluate(()=>{
    const link=Array.from(document.querySelectorAll<HTMLAnchorElement>('.ar-scanner a')).find(node=>node.textContent?.trim()==='查看內容');
    const rect=link?.getBoundingClientRect();
    if(!link||!rect?.width||!rect.height||getComputedStyle(link).visibility!=='visible')return false;
    const canvas=document.querySelector<HTMLCanvasElement>('.ar-stage .ar-flat-layer');
    if(!canvas?.width||!canvas.height)return false;
    const c=canvas.getContext('2d');
    return c!==null&&c.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3&&v>0);
  }),{timeout:30000,intervals:[100]}).toBe(true);
  await expect(page.locator('.ar-spatial-layer')).toHaveAttribute('data-renderer','webgl');
  await expect.poll(async()=>Number(await page.locator('.ar-spatial-layer').getAttribute('data-triangles'))).toBeGreaterThan(0);
  await withArCaptureFailureAttachment(async()=>{
    await page.getByRole('button',{name:'拍照',exact:true}).click();await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toBeVisible();
  },()=>page.evaluate(()=>(window as unknown as {__arCaptureDiagnosticRead:()=>unknown}).__arCaptureDiagnosticRead()),
  body=>testInfo.attach('ar-capture-stages.json',{body,contentType:'application/json'}));
  await page.getByRole('button',{name:'X',exact:true}).click();await expect(page.getByRole('button',{name:'X',exact:true})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Facebook',exact:true}).click();await expect(page.getByRole('button',{name:'Facebook',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'繼續掃描',exact:true})).toBeEnabled();
  await expect.poll(()=>page.evaluate(()=>(window as any).arTestStream.getTracks().every((track:MediaStreamTrack)=>track.readyState==='ended'))).toBe(true);
  await expect(page.locator('.ar-spatial-layer')).toHaveAttribute('data-renderer','stopped');
  await page.screenshot({path:test.info().outputPath('ar/capture-platforms.png'),fullPage:true});
});

test('AR-UI-06 selecting an image preserves delayed initial targets, events and scene loads',async({page,e2eAuthPool})=>{
  test.setTimeout(120000);
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);
  await publish(page,createArExperience(pattern,{version:1,kind:'text',text:'Synthetic delayed load'}),'Synthetic delayed-load target');
  await page.goto('/#skills');
  let release!:()=>void;const held=new Promise<void>(resolve=>release=resolve),arrivals=new Set<string>();
  const responses:Promise<void>[]=[];
  for(const path of ['/ar/targets','/events','/ar/scene'])await page.route(`**/api/v1${path}`,async route=>{
    if(route.request().method()!=='GET')return route.continue();
    const response=await route.fetch();expect(response.status()).toBe(200);arrivals.add(path);
    const sent=held.then(()=>route.fulfill({response}));responses.push(sent);await sent;
  });
  try{
    await page.goto('/#ar');await expect.poll(()=>arrivals.size).toBe(3);
    await page.getByRole('button',{name:'製作圖案',exact:true}).click();
    await page.getByLabel('選擇衣服或海報上的圖片').setInputFiles({name:'synthetic-card.png',mimeType:'image/png',buffer:png});
    await expect(page.getByRole('img',{name:'待辨識的完整圖案'})).toBeVisible();
    release();await Promise.all(responses);
    await page.getByRole('button',{name:'掃描圖案',exact:true}).click();
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:900});await page.screenshot({path:test.info().outputPath(`ar-review/initial-load-${width}.png`),fullPage:true});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    await expect(page.getByText('正在找圖案…',{exact:true})).toHaveCount(0);
    await expect(page.getByText('Synthetic delayed-load target',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'製作圖案',exact:true}).click();
    await expect(page.getByText('圖案儲存尚未啟用，可以先下載和試掃。',{exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'編譯圖案',exact:true}).click();
    await expect(page.getByRole('button',{name:'發布 AR 圖案',exact:true})).toBeEnabled({timeout:60000});
  }finally{release();await Promise.allSettled(responses);}
});

test('AR-UI-07 cancelling compilation leaves the selected image usable without a late abort error',async({page})=>{
  await login(page);await page.getByRole('button',{name:'製作圖案',exact:true}).click();
  await page.getByLabel('選擇衣服或海報上的圖片').setInputFiles({name:'synthetic-card.png',mimeType:'image/png',buffer:png});
  await expect(page.getByRole('img',{name:'待辨識的完整圖案'})).toBeVisible();
  await page.getByRole('button',{name:'編譯圖案',exact:true}).click();
  await page.getByRole('button',{name:'取消處理',exact:true}).click();
  await expect(page.getByText('已取消處理，圖片仍保留。',{exact:true})).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'編譯圖案',exact:true})).toBeEnabled();
  await expect(page.locator('iframe[title="AR 圖案處理"]')).toHaveCount(0);
  await page.getByLabel('更換圖案',{exact:true}).setInputFiles({name:'replacement-card.png',mimeType:'image/png',buffer:png});
  await expect(page.getByText('圖片已留在裝置上，按「編譯圖案」繼續。',{exact:true})).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('AR-UI-08 failed public refresh stops the camera until explicit metadata reload',async({page,e2eAuthPool},testInfo)=>{
  test.setTimeout(90000);
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);
  const path=await publish(page,createArExperience(pattern,{version:1,kind:'effect',effect:'halo',text:'Synthetic refresh recovery'}),'Synthetic refresh recovery');
  let failRefresh=false,failedReads=0,metadataReads=0;
  await page.route(`**/api/v1/public${path}`,async route=>{
    metadataReads++;
    if(failRefresh){failedReads++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'ar_pattern_unavailable'})});}
    else await route.continue();
  });
  await page.route('**/_ar-test/positive.webm',route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL('../fixtures/community-ar/positive.webm',import.meta.url))}));
  await page.addInitScript(()=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{const replay=document.createElement('video');replay.src='/_ar-test/positive.webm';replay.loop=true;replay.muted=true;replay.playsInline=true;await replay.play();await new Promise<void>(resolve=>replay.requestVideoFrameCallback(()=>resolve()));(window as any).arReplay=replay;const stream=(replay as HTMLVideoElement&{captureStream:()=>MediaStream}).captureStream();(window as any).arTestStream=stream;return stream;}});});
  try{
    await page.goto(path);await page.getByRole('button',{name:'開啟相機',exact:true}).click();
    await expect(page.getByRole('link',{name:'查看內容',exact:true})).toBeVisible({timeout:30000});
    failRefresh=true;
    await expect.poll(()=>failedReads,{timeout:20000}).toBeGreaterThan(0);
    await page.waitForTimeout(750);
    expect(failedReads,'tracker frames must not repeat a failed metadata refresh').toBe(1);
    await expect.poll(()=>page.evaluate(()=>(window as any).arTestStream.getTracks().every((track:MediaStreamTrack)=>track.readyState==='ended'))).toBe(true);
    await expect(page.getByRole('link',{name:'查看內容',exact:true})).toHaveCount(0);
    expect(await page.locator('.ar-flat-layer').evaluate(node=>{const c=(node as HTMLCanvasElement).getContext('2d')!;return c.getImageData(0,0,c.canvas.width,c.canvas.height).data.every((v,i)=>i%4!==3||v===0);})).toBe(true);
    await expect(page.locator('.ar-spatial-layer')).toHaveAttribute('data-renderer','stopped');
    await expect(page.getByRole('button',{name:'重新載入圖案',exact:true})).toBeEnabled();
    for(const width of [390,768,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath(`refresh-error-${width}.png`),fullPage:true});}
    const beforeReload=metadataReads;failRefresh=false;
    await page.getByRole('button',{name:'重新載入圖案',exact:true}).click();
    await expect(page.getByRole('button',{name:'開啟相機',exact:true})).toBeEnabled();
    expect(metadataReads).toBe(beforeReload+1);
    await page.getByRole('button',{name:'開啟相機',exact:true}).click();
    await expect(page.getByRole('link',{name:'查看內容',exact:true})).toBeVisible({timeout:30000});
    await page.getByRole('button',{name:'暫停相機',exact:true}).click();
  }finally{await page.evaluate(()=>{(window as any).arReplay?.pause();(window as any).arTestStream?.getTracks().forEach((track:MediaStreamTrack)=>track.stop());});}
});

test('AR-UI-10 real WebGL previews have visible pixels, respond to rotation and recover a lost graphics context',async({page},testInfo)=>{
  test.setTimeout(90000);await page.emulateMedia({reducedMotion:'reduce'});await login(page);
  await page.getByRole('button',{name:'製作圖案',exact:true}).click();
  await page.getByLabel('自訂文字、特效、圖片或影片').check();await page.getByRole('button',{name:'特效',exact:true}).click();
  const canvas=page.getByRole('img',{name:'有深度與透視的 3D 特效預覽'});
  await canvas.scrollIntoViewIfNeeded();await expect(canvas).toHaveAttribute('data-renderer','webgl');
  await expect(page.getByRole('button',{name:'播放動畫',exact:true})).toBeVisible();
  for(const effect of ['sparkle','halo','confetti']){
    await page.getByLabel('選擇特效').selectOption(effect);await canvas.scrollIntoViewIfNeeded();
    await expect.poll(async()=>Number(await canvas.getAttribute('data-triangles'))).toBeGreaterThan(0);
    const screenshot=await canvas.screenshot(),pixels=await sharp(screenshot).ensureAlpha().raw().toBuffer();let bright=0;
    for(let i=0;i<pixels.length;i+=4)if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>110)bright++;
    expect(bright,`${effect} must render actual bright 3D geometry`).toBeGreaterThan(50);
    await canvas.screenshot({path:testInfo.outputPath(`spatial-${effect}.png`)});
  }
  const rotation=page.getByLabel('轉動預覽');await rotation.focus();await rotation.press('Home');await expect(rotation).toHaveValue('-55');
  const before=createHash('sha256').update(await canvas.screenshot()).digest('hex');
  await rotation.press('End');await expect(rotation).toHaveValue('55');
  await expect.poll(async()=>createHash('sha256').update(await canvas.screenshot()).digest('hex')).not.toBe(before);
  const lost=await canvas.evaluate(node=>{const gl=(node as HTMLCanvasElement).getContext('webgl')!,extension=gl.getExtension('WEBGL_lose_context');if(!extension)return false;extension.loseContext();return true;});expect(lost).toBe(true);
  await expect(page.getByText('這台裝置暫時無法顯示 3D 預覽，掃描時會使用精簡特效。',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'重試預覽',exact:true}).click();await expect(canvas).toHaveAttribute('data-renderer','webgl');
  await expect.poll(async()=>Number(await canvas.getAttribute('data-triangles'))).toBeGreaterThan(0);
  await page.getByRole('button',{name:'文字',exact:true}).click();await expect(canvas).toHaveCount(0);
});

test('AR-UI-11 immersive camera fits narrow screens and restores focus and page scrolling on Escape',async({page,e2eAuthPool},testInfo)=>{
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);const path=await publish(page,createArExperience(pattern,{version:1,kind:'text',text:'Synthetic expanded camera'}),'Synthetic expanded camera');await page.goto(path);
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:844});await page.getByRole('button',{name:'展開相機',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'AR 相機'});await expect(dialog).toBeVisible();
    const rect=await dialog.boundingBox();expect(rect!.x).toBe(0);expect(rect!.y).toBe(0);expect(rect!.width).toBe(width);expect(Math.abs(rect!.height-844)).toBeLessThan(2);
    expect(await page.evaluate(()=>document.body.style.overflow)).toBe('hidden');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`immersive-${width}.png`)});
    await page.getByRole('button',{name:'縮小相機',exact:true}).press('Escape');await expect(page.getByRole('dialog',{name:'AR 相機'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'展開相機',exact:true})).toBeFocused();expect(await page.evaluate(()=>document.body.style.overflow)).not.toBe('hidden');
  }
});

test('AR-UI-13 failure of the optional 3D preview preserves the authored draft and editor controls',async({page})=>{
  await page.route(/\/assets\/SpatialPreview-[^/]+\.js$/,route=>route.abort('failed'));
  await login(page);await page.getByRole('button',{name:'製作圖案',exact:true}).click();await page.getByLabel('自訂文字、特效、圖片或影片').check();
  await page.getByLabel('要顯示的文字').fill('預覽斷線也要保留的介紹');await page.getByRole('button',{name:'特效',exact:true}).click();
  await expect(page.getByText('3D 預覽暫時無法載入，仍可繼續編輯並發布圖案。',{exact:true})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'介紹文字（選填）',exact:true})).toHaveValue('預覽斷線也要保留的介紹');await page.getByLabel('選擇特效').selectOption('halo');
  await expect(page.getByLabel('選擇特效')).toHaveValue('halo');await page.getByRole('button',{name:'文字',exact:true}).click();
  await expect(page.getByLabel('要顯示的文字')).toHaveValue('預覽斷線也要保留的介紹');await expect(page.getByLabel('選擇衣服或海報上的圖片')).toBeEnabled();
});

test('AR-UI-12 devices without a second WebGL context still track, draw fallback effects and capture',async({page,e2eAuthPool},testInfo)=>{
  test.setTimeout(90000);await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);const path=await publish(page,createArExperience(pattern,{version:1,kind:'effect',text:'Synthetic fallback camera',effect:'confetti'}),'Synthetic fallback camera');
  await page.route('**/_ar-test/positive.webm',route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL('../fixtures/community-ar/positive.webm',import.meta.url))}));
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,kind:string,...args:unknown[]){if(this.classList.contains('ar-spatial-layer')&&kind==='webgl')return null;return (original as any).call(this,kind,...args);} as typeof original;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{const replay=document.createElement('video');replay.src='/_ar-test/positive.webm';replay.loop=true;replay.muted=true;replay.playsInline=true;await replay.play();await new Promise<void>(resolve=>replay.requestVideoFrameCallback(()=>resolve()));(window as any).arReplay=replay;const stream=(replay as HTMLVideoElement&{captureStream:()=>MediaStream}).captureStream();(window as any).arTestStream=stream;return stream;}});
  });
  await page.addInitScript(installArCaptureDiagnostics);
  try{
    await page.goto(path);await page.getByRole('button',{name:'開啟相機',exact:true}).click();
    // Tracking and fallback state can precede drawing, and target loss clears the canvas.
    // Observe all three in one browser turn, within the original acquisition budget.
    await expect.poll(()=>page.evaluate(()=>{
      const visible=(node:Element|undefined)=>{const rect=node?.getBoundingClientRect();return !!rect?.width&&!!rect.height&&getComputedStyle(node!).visibility==='visible';};
      const link=Array.from(document.querySelectorAll('.ar-scanner a')).find(node=>node.textContent?.trim()==='查看內容');
      const fallback=Array.from(document.querySelectorAll('.ar-scanner .field-hint')).find(node=>node.textContent?.trim()==='目前使用精簡特效，可以繼續掃描與拍照。');
      if(!visible(link)||!visible(fallback))return false;
      const canvas=document.querySelector<HTMLCanvasElement>('.ar-flat-layer');
      if(!canvas?.width||!canvas.height)return false;
      const context=canvas.getContext('2d');
      return context!==null&&context.getImageData(0,0,canvas.width,canvas.height).data.some((value,index)=>index%4===3&&value>0);
    }),{timeout:30000,intervals:[100]}).toBe(true);
    await withArCaptureFailureAttachment(async()=>{
      await page.getByRole('button',{name:'拍照',exact:true}).click();await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toBeVisible();
    },()=>page.evaluate(()=>(window as unknown as {__arCaptureDiagnosticRead:()=>unknown}).__arCaptureDiagnosticRead()),
    body=>testInfo.attach('ar-capture-stages.json',{body,contentType:'application/json'}));
    await expect.poll(()=>page.evaluate(()=>(window as any).arTestStream.getTracks().every((track:MediaStreamTrack)=>track.readyState==='ended'))).toBe(true);
  }finally{await page.evaluate(()=>{(window as any).arReplay?.pause();(window as any).arTestStream?.getTracks().forEach((track:MediaStreamTrack)=>track.stop());});}
});

test('AR-UI-09 storage-limit retries retain one target and known failure permits confirmed abandonment',async({page,e2eAuthPool},testInfo)=>{
  test.setTimeout(120000);
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);
  await publish(page,createArExperience(pattern,{version:1,kind:'text',text:'Synthetic quota occupant'}),'Synthetic quota occupant');
  await page.evaluate(async()=>{
    const session=await (await fetch('/api/v1/session')).json(),own=await (await fetch('/api/v1/ar/targets')).json();
    const target=own.items.find((item:{title:string})=>item.title==='Synthetic quota occupant');
    const response=await fetch(`/api/v1/ar/targets/${target.target_id}/withdraw`,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf_token,'Idempotency-Key':crypto.randomUUID(),'If-Match':`"${target.aggregate_version}"`},body:'{}'});
    if(response.status!==200)throw new Error('AR retained quota fixture withdrawal '+response.status);
  });
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET retained_byte_limit=20971520 WHERE purpose='member.ar-target'");
  let creates=0;const uploads:{url:string;key:string|undefined;version:string|undefined}[]=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(request.method()==='POST'&&path==='/api/v1/ar/targets')creates++;
    if(request.method()==='PUT'&&/^\/api\/v1\/ar\/targets\/[^/]+\/pattern$/.test(path))uploads.push({url:path,key:request.headers()['idempotency-key'],version:request.headers()['if-match']});
  });
  async function prepare(title:string){
    await page.getByRole('button',{name:'製作圖案',exact:true}).click();
    await page.getByLabel('選擇衣服或海報上的圖片').setInputFiles({name:'synthetic-card.png',mimeType:'image/png',buffer:png});
    await page.getByRole('button',{name:'編譯圖案',exact:true}).click();
    await expect(page.getByRole('button',{name:'用相機試掃',exact:true})).toBeEnabled({timeout:60000});
    await page.getByLabel('自訂文字、特效、圖片或影片').check();await page.getByLabel('要顯示的文字').fill(title);
    await page.getByLabel('圖案名稱',{exact:true}).fill(title);
  }
  async function quotaFailure(){
    const response=page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().endsWith('/pattern')&&response.status()===409);
    await page.getByRole('button',{name:/^(發布 AR 圖案|重試原發布)$/}).click();
    expect((await (await response).json()).code).toBe('ar_storage_limit');
    await expect(page.getByRole('alert').filter({hasText:'儲存空間已達上限'})).toBeVisible();
    // The rejection is shown before the targets refresh settles; wait until the original operation unlocks.
    await expect(page.getByRole('button',{name:'重試原發布',exact:true})).toBeEnabled();
  }
  await prepare('Synthetic quota retry');await quotaFailure();await quotaFailure();
  expect(creates,'retry must not create another retained target').toBe(1);
  expect(uploads).toHaveLength(2);expect(uploads[1]).toEqual(uploads[0]);
  await expect(page.getByRole('button',{name:'重試原發布',exact:true})).toBeEnabled();
  await expect(page.getByLabel('圖案名稱',{exact:true})).toBeDisabled();await expect(page.getByLabel('更換圖案',{exact:true})).toBeDisabled();
  await page.screenshot({path:testInfo.outputPath('storage-limit-retry.png'),fullPage:true});
  let confirmation='';page.once('dialog',async dialog=>{confirmation=dialog.message();await dialog.dismiss();});
  await page.getByRole('button',{name:'掃描圖案',exact:true}).click();expect(confirmation).toContain('草稿會保留');
  await expect(page.getByRole('button',{name:'重試原發布',exact:true})).toBeVisible();
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await page.getByRole('button',{name:'重試原發布',exact:true}).click();await expect(page.getByLabel('給朋友的掃描連結',{exact:true})).toBeVisible();
  expect(creates).toBe(1);expect(uploads).toHaveLength(3);expect(uploads[2]).toEqual(uploads[0]);
  const target=await e2eAuthPool.query("SELECT state FROM community_ar_targets WHERE title='Synthetic quota retry'");expect(target.rows).toEqual([{state:'published'}]);
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET retained_byte_limit=20971520 WHERE purpose='member.ar-target'");
  await prepare('Synthetic quota abandonment');await quotaFailure();
  confirmation='';page.once('dialog',async dialog=>{confirmation=dialog.message();await dialog.accept();});
  await page.getByRole('button',{name:'掃描圖案',exact:true}).click();expect(confirmation).toContain('草稿會保留');
  await expect(page.getByRole('heading',{name:'今天想探索什麼？',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'製作圖案',exact:true}).click();
  await expect(page.getByRole('img',{name:'待辨識的完整圖案'})).toHaveCount(0);await expect(page.getByRole('button',{name:'重試原發布',exact:true})).toHaveCount(0);
  const abandoned=await e2eAuthPool.query("SELECT state,asset_id FROM community_ar_targets WHERE title='Synthetic quota abandonment'");expect(abandoned.rows).toEqual([{state:'draft',asset_id:null}]);
  expect(creates).toBe(2);
});

function installArHeldCapture(){
  const native=HTMLCanvasElement.prototype.toBlob;
  const held:{canvas:HTMLCanvasElement;callback:BlobCallback;type?:string;quality?:number}[]=[];
  const state={
    calls:0,streams:[] as MediaStream[],replays:[] as HTMLVideoElement[],snapshots:[] as HTMLCanvasElement[],
    pending:()=>held.length,
    release:(fail=false)=>{const call=held.shift();if(!call)throw new Error('No held AR JPEG');if(fail)call.callback(null);else native.call(call.canvas,call.callback,call.type,call.quality);},
  };
  (window as any).arHeldCapture=state;
  HTMLCanvasElement.prototype.toBlob=function(callback,type,quality){
    if(type==='image/jpeg'){state.snapshots.push(this);held.push({canvas:this,callback,type,quality});}
    else native.call(this,callback,type,quality);
  };
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
    state.calls++;const replay=document.createElement('video');state.replays.push(replay);replay.src='/_ar-test/positive.webm';replay.loop=true;replay.muted=true;replay.playsInline=true;
    await replay.play();await new Promise<void>(resolve=>replay.requestVideoFrameCallback(()=>resolve()));
    const stream=(replay as HTMLVideoElement&{captureStream:()=>MediaStream}).captureStream();state.streams.push(stream);return stream;
  }});
}

test('AR-UI-14 capture quiesces the camera before encoding and publishes only the owned photo',async({page,e2eAuthPool})=>{
  test.setTimeout(90000);
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);const path=await publish(page,createArExperience(pattern,{version:1,kind:'effect',text:'Synthetic quiesced photo',effect:'sparkle'}),'Synthetic quiesced photo');
  await page.route('**/_ar-test/positive.webm',route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL('../fixtures/community-ar/positive.webm',import.meta.url))}));
  await page.addInitScript(installArHeldCapture);
  try{
    await page.goto(path);await page.getByRole('button',{name:'開啟相機',exact:true}).click();
    await expect(page.getByRole('button',{name:'拍照',exact:true})).toBeEnabled();
    await expect.poll(()=>page.getByLabel('相機即時畫面').evaluate(node=>(node as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
    await expect(page.locator('.ar-spatial-layer')).toHaveAttribute('data-renderer','webgl');
    await page.getByRole('button',{name:'拍照',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as any).arHeldCapture.pending())).toBe(1);
    expect(await page.evaluate(()=>{const tracks=(window as any).arHeldCapture.streams.flatMap((stream:MediaStream)=>stream.getTracks());return tracks.length>0&&tracks.every((track:MediaStreamTrack)=>track.readyState==='ended');})).toBe(true);
    expect(await page.getByLabel('相機即時畫面').evaluate(node=>(node as HTMLVideoElement).srcObject===null)).toBe(true);
    await expect(page.locator('.ar-scanner .ar-status')).toHaveText('正在產生照片…');
    await expect(page.locator('.ar-stage-intro strong')).toHaveText('正在產生照片…');
    await expect(page.getByRole('button',{name:'繼續掃描',exact:true})).toBeDisabled();
    await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toHaveCount(0);
    await expect(page.locator('.ar-spatial-layer')).toHaveAttribute('data-renderer','stopped');
    await page.evaluate(()=>(window as any).arHeldCapture.release());
    await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toBeVisible();
    await expect(page.getByRole('button',{name:'繼續掃描',exact:true})).toBeEnabled();
    await expect(page.locator('.ar-scanner .ar-status')).toHaveText('相機已暫停。可以分享照片，或繼續掃描。');
    expect(await page.evaluate(()=>(window as any).arHeldCapture.snapshots.every((canvas:HTMLCanvasElement)=>canvas.width===0&&canvas.height===0))).toBe(true);
  }finally{await page.evaluate(()=>{const state=(window as any).arHeldCapture;state.replays.forEach((replay:HTMLVideoElement)=>replay.pause());state.streams.forEach((stream:MediaStream)=>stream.getTracks().forEach(track=>track.stop()));});}
});

test('AR-UI-15 encoding failure needs an explicit restart, and a cancelled capture never publishes late',async({page,e2eAuthPool})=>{
  test.setTimeout(90000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await e2eAuthPool.query("UPDATE domain_media_storage_policy SET mode='r2_only',policy_revision='synthetic-e2e-ar-v1',persistence_allowed=true,retained_byte_limit=104857600 WHERE purpose='member.ar-target'");
  await login(page);const path=await publish(page,createArExperience(pattern,{version:1,kind:'effect',text:'Synthetic capture recovery',effect:'halo'}),'Synthetic capture recovery');
  await page.route('**/_ar-test/positive.webm',route=>route.fulfill({contentType:'video/webm',body:readFileSync(new URL('../fixtures/community-ar/positive.webm',import.meta.url))}));
  await page.addInitScript(installArHeldCapture);
  try{
    await page.goto(path);await page.getByRole('button',{name:'開啟相機',exact:true}).click();
    await expect(page.getByRole('button',{name:'拍照',exact:true})).toBeEnabled();
    await expect.poll(()=>page.getByLabel('相機即時畫面').evaluate(node=>(node as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
    await page.getByRole('button',{name:'拍照',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as any).arHeldCapture.pending())).toBe(1);
    await page.evaluate(()=>(window as any).arHeldCapture.release(true));
    await expect(page.getByRole('alert')).toHaveText('照片未產生，請重新開啟相機再拍一次。');
    await expect(page.getByRole('button',{name:'拍照',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'重新開啟',exact:true})).toBeEnabled();
    await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toHaveCount(0);
    const calls=await page.evaluate(()=>(window as any).arHeldCapture.calls);
    await page.waitForTimeout(1000);expect(await page.evaluate(()=>(window as any).arHeldCapture.calls)).toBe(calls);
    await page.getByRole('button',{name:'重新開啟',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as any).arHeldCapture.calls)).toBe(calls+1);
    await expect(page.getByRole('button',{name:'拍照',exact:true})).toBeEnabled();
    await expect.poll(()=>page.getByLabel('相機即時畫面').evaluate(node=>(node as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
    await page.getByRole('button',{name:'拍照',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>(window as any).arHeldCapture.pending())).toBe(1);
    await page.evaluate(()=>{
      const previous=Object.getOwnPropertyDescriptor(document,'visibilityState');
      try{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));}
      finally{if(previous)Object.defineProperty(document,'visibilityState',previous);else delete (document as any).visibilityState;}
    });
    await expect(page.getByRole('button',{name:'繼續掃描',exact:true})).toBeDisabled();
    await page.evaluate(()=>(window as any).arHeldCapture.release());
    await expect(page.getByRole('button',{name:'繼續掃描',exact:true})).toBeEnabled();
    await expect(page.getByRole('img',{name:'剛拍攝的相機與 AR 合成照片'})).toHaveCount(0);
    expect(await page.evaluate(()=>(window as any).arHeldCapture.snapshots.every((canvas:HTMLCanvasElement)=>canvas.width===0&&canvas.height===0))).toBe(true);
    expect(errors).toEqual([]);
  }finally{await page.evaluate(()=>{const state=(window as any).arHeldCapture;state.replays.forEach((replay:HTMLVideoElement)=>replay.pause());state.streams.forEach((stream:MediaStream)=>stream.getTracks().forEach(track=>track.stop()));});}
});
