// tsx scripts/render-line-rich-menu.ts; renders only the reviewed HTML, never deployment files.
import {execFileSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import sharp from 'sharp';
import {lineRichMenu} from '../modules/line-channel/rich-menu';
const fonts=execFileSync('fc-list',[],{encoding:'utf8'});
if(!/Noto Sans CJK/i.test(fonts)){console.error('Noto Sans CJK is missing; PNG not rendered.');process.exitCode=1;}
else{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:2500,height:1686},deviceScaleFactor:1});
  await page.setContent(await readFile('modules/line-channel/assets/rich-menu.html','utf8'),{waitUntil:'load'});
  // Use the original logo. Ensure artwork and LINE hit areas agree before rendering.
  const logo='data:image/png;base64,'+(await readFile('apps/portal-web/public/brand/freedom-workshop-compact-transparent.png')).toString('base64');
  await page.evaluate(async src=>{await Promise.all([...document.images].map(image=>{image.src=src;return image.decode();}));},logo);
  await page.evaluate('document.fonts.ready');
  const cells=await page.locator('main > section').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {label:n.querySelector('h1')?.textContent,x:r.x+r.width/2,y:r.y+r.height/2};}));
  const {areas}=lineRichMenu('preview');
  if(cells.length!==areas.length||cells.some(({label,x,y},i)=>{const {action,bounds:b}=areas[i];return label!==action.label||x!==b.x+b.width/2||y!==b.y+b.height/2;}))throw Error('Rich menu artwork does not match destinations');
  const screenshot=await page.screenshot({type:'png',clip:{x:0,y:0,width:2500,height:1686}});
  const image=await sharp(screenshot).png({palette:true,colours:128,compressionLevel:9}).toBuffer();
  if(image.length>1000000)throw Error('LINE rich menu exceeds 1 MB');
  const metadata=await sharp(image).metadata();if(metadata.width!==2500||metadata.height!==1686)throw Error('Invalid rich menu dimensions');
  await writeFile('modules/line-channel/assets/rich-menu.png',image);console.log(`Rich menu: 2500×1686, ${image.length} bytes`);
 }finally{await browser.close();}
}
