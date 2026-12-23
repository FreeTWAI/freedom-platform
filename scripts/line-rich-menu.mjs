// Plan is safe without credentials. --apply performs the reviewed LINE API plan.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {tsImport} from 'tsx/esm/api';
const {lineRichMenu}=await tsImport('../modules/line-channel/rich-menu.ts',import.meta.url);
class LineMenuError extends Error {}
export async function provisionLineRichMenu({apply=false,replace=false,liffId,token,image,fetch:transport=globalThis.fetch,log=console.log}={}){
 const menu=lineRichMenu(liffId||'LINE_LIFF_ID');
 if(!apply){log('PLAN: validate → create → upload → set default'+(replace?' → list → delete previous 自由工坊入口 menus':''));log(JSON.stringify(menu,null,2));return menu;}
 if(!token||!liffId)throw Error('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN and LINE_LIFF_ID are required');
 const artwork=image??await readFile(new URL('../modules/line-channel/assets/rich-menu.png',import.meta.url));
 if(!artwork.byteLength||artwork.byteLength>1000000)throw Error('Rich menu PNG must be between 1 byte and 1 MB');
 const call=async(step,url,method='POST',body,contentType='application/json')=>{
  let response;
  try{
   response=await transport(url,{method,headers:{Authorization:`Bearer ${token}`,...body===undefined?{}:{'Content-Type':contentType}},body,redirect:'manual',signal:AbortSignal.timeout(5000)});
   if(!response.ok){
    const answer=await response.json().catch(()=>null);
    let message=typeof answer?.message==='string'?answer.message:'';
    if(typeof body==='string')message=message.replaceAll(body,'[redacted]');
    // The provider may echo the request in any serialization: drop the exact token, any bearer value, header lines and every
    // long opaque run (escaped, URL-encoded or cut-off copies of a token) before the length limit.
    message=message.replaceAll(token,'[redacted]').replace(/\bbearer\s+\S+/gi,'[redacted]')
     .replace(/\b(?:authorization|content-type)["'\\]*\s*[:=][^\r\n]*/gi,'[redacted]').replace(/[A-Za-z0-9+/=_%.\\-]{24,}/g,'[redacted]').slice(0,200);
    throw new LineMenuError(`${step} HTTP ${response.status}${message?' '+JSON.stringify(message):''}`);
   }
   if(step==='create'||step==='list')return await response.json();
  }catch(error){
   if(error instanceof LineMenuError)throw error;
   if(response)throw new LineMenuError(`${step} HTTP ${response.status}`);
   const code=error?.cause?.code??error?.code;
   const safeCode=typeof code==='string'&&/^[A-Z][A-Z0-9_]{0,39}$/.test(code)&&!code.includes(token);
   throw new LineMenuError(safeCode?`${step} ${code}`:step);
  }
 };
 const api='https://api.line.me/v2/bot',json=JSON.stringify(menu);
 await call('validate',api+'/richmenu/validate','POST',json);
 const created=await call('create',api+'/richmenu','POST',json);
 if(typeof created?.richMenuId!=='string'||!/^richmenu-[A-Za-z0-9_-]+$/.test(created.richMenuId))throw new LineMenuError('create: LINE returned an invalid rich menu ID');
 const id=created.richMenuId;
 await call('upload','https://api-data.line.me/v2/bot/richmenu/'+id+'/content','POST',artwork,'image/png');
 await call('set default',api+'/user/all/richmenu/'+id);
 if(replace){
  const listed=await call('list',api+'/richmenu/list','GET');
  for(const old of listed.richmenus??[])if(old.richMenuId!==id&&old.name===menu.name&&/^richmenu-[A-Za-z0-9_-]+$/.test(old.richMenuId))await call('delete',api+'/richmenu/'+old.richMenuId,'DELETE');
 }
 log('LINE rich menu provisioned');return {richMenuId:id};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);
 if(args.some(arg=>!['--apply','--replace'].includes(arg))){console.error('Usage: node scripts/line-rich-menu.mjs [--apply] [--replace]');process.exitCode=1;}
 else try{await provisionLineRichMenu({apply:args.includes('--apply'),replace:args.includes('--replace'),liffId:process.env.LINE_LIFF_ID,token:process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN});}catch(error){console.error('line_rich_menu_failed'+(error instanceof LineMenuError?' '+error.message:''));process.exitCode=1;}
}
