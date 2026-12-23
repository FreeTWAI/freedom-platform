// Plan is safe without credentials. --apply performs the reviewed LINE API plan.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {tsImport} from 'tsx/esm/api';
const {lineRichMenu}=await tsImport('../modules/line-channel/rich-menu.ts',import.meta.url);
export async function provisionLineRichMenu({apply=false,replace=false,liffId,token,image,fetch:transport=globalThis.fetch,log=console.log}={}){
 const menu=lineRichMenu(liffId||'LINE_LIFF_ID');
 if(!apply){log('PLAN: validate → create → upload → set default'+(replace?' → list → delete previous 自由工坊入口 menus':''));log(JSON.stringify(menu,null,2));return menu;}
 if(!token||!liffId)throw Error('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN and LINE_LIFF_ID are required');
 const artwork=image??await readFile(new URL('../modules/line-channel/assets/rich-menu.png',import.meta.url));
 if(!artwork.byteLength||artwork.byteLength>1000000)throw Error('Rich menu PNG must be between 1 byte and 1 MB');
 const call=async(url,method='POST',body,contentType='application/json')=>{
  const response=await transport(url,{method,headers:{Authorization:`Bearer ${token}`,...body===undefined?{}:{'Content-Type':contentType}},body,redirect:'manual',signal:AbortSignal.timeout(5000)});
  if(!response.ok){void response.body?.cancel().catch(()=>{});throw Error('LINE rich menu operation failed');}return response;
 };
 const api='https://api.line.me/v2/bot',json=JSON.stringify(menu);
 await call(api+'/richmenu/validate','POST',json);
 const created=await (await call(api+'/richmenu','POST',json)).json();
 if(typeof created.richMenuId!=='string'||!/^richmenu-[A-Za-z0-9_-]+$/.test(created.richMenuId))throw Error('LINE returned an invalid rich menu ID');
 const id=created.richMenuId;
 await call('https://api-data.line.me/v2/bot/richmenu/'+id+'/content','POST',artwork,'image/png');
 await call(api+'/user/all/richmenu/'+id);
 if(replace){
  const listed=await (await call(api+'/richmenu/list','GET')).json();
  for(const old of listed.richmenus??[])if(old.richMenuId!==id&&old.name===menu.name&&/^richmenu-[A-Za-z0-9_-]+$/.test(old.richMenuId))await call(api+'/richmenu/'+old.richMenuId,'DELETE');
 }
 log('LINE rich menu provisioned');return {richMenuId:id};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);
 if(args.some(arg=>!['--apply','--replace'].includes(arg))){console.error('Usage: node scripts/line-rich-menu.mjs [--apply] [--replace]');process.exitCode=1;}
 else try{await provisionLineRichMenu({apply:args.includes('--apply'),replace:args.includes('--replace'),liffId:process.env.LINE_LIFF_ID,token:process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN});}catch{console.error('line_rich_menu_failed');process.exitCode=1;}
}
