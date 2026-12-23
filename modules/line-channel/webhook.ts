import {createHmac,timingSafeEqual} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {transaction} from '../../packages/db/index.js';
import {Problem,requireCondition} from '../../packages/shared/problem.js';
import type {LineOptions} from './identity.js';
import {lineLiffUrl} from './constants.js';
const MAX_BODY=1024*1024;
const eventSchema=z.object({webhookEventId:z.string().min(1).max(255),type:z.string(),replyToken:z.string().min(1).max(2048).optional(),source:z.object({type:z.string()}).passthrough().optional(),message:z.object({type:z.string()}).passthrough().optional()}).passthrough();
export async function receiveLineWebhook(pool:Pool,request:Request,line:LineOptions,afterResponse?:(work:()=>Promise<void>)=>void){
 requireCondition(line.channelSecret,404,'not_found','找不到這個頁面。');
 const signature=request.headers.get('x-line-signature')??'';
 requireCondition(/^[A-Za-z0-9+/]{43}=$/.test(signature),401,'invalid_line_signature','LINE 簽章不正確。');
 requireCondition(!request.headers.has('Content-Length')||Number(request.headers.get('Content-Length'))<=MAX_BODY,413,'body_too_large','請求內容過大。');
 const chunks:Uint8Array[]=[];let size=0;const reader=request.body?.getReader();
 if(reader)try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){void reader.cancel().catch(()=>{});throw new Problem(413,'body_too_large','請求內容過大。');}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=Buffer.concat(chunks),expected=createHmac('sha256',line.channelSecret).update(bytes).digest(),actual=Buffer.from(signature,'base64');
 requireCondition(actual.toString('base64')===signature&&actual.length===expected.length&&timingSafeEqual(actual,expected),401,'invalid_line_signature','LINE 簽章不正確。');
 let parsed:unknown;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new Problem(400,'invalid_line_webhook','LINE 事件格式不正確。');}
 const {events}=z.object({events:z.array(eventSchema).max(1000)}).parse(parsed);
 const replies=await transaction(pool,async q=>{
  await q.query("DELETE FROM line_webhook_events WHERE event_id IN (SELECT event_id FROM line_webhook_events WHERE received_at<now()-interval '7 days' ORDER BY received_at LIMIT 500)");
  const tokens:string[]=[];
  for(const event of events){const saved=await q.query('INSERT INTO line_webhook_events(event_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING event_id',[event.webhookEventId]);
   // Only a one-to-one chat gets the entry link; a group or a room is never answered.
   if(saved.rowCount&&event.replyToken&&event.source?.type==='user'&&(event.type==='follow'||event.type==='message'&&event.message?.type==='text'))tokens.push(event.replyToken);
  }return tokens;
 });
 if(line.accessToken&&replies.length){
  const work=async()=>{const signal=AbortSignal.timeout(1500);await Promise.all(replies.map(async replyToken=>{try{
   const response=await (line.transport??fetch)('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${line.accessToken}`},body:JSON.stringify({replyToken,messages:[{type:'text',text:lineLiffUrl(line.liffId)}]}),signal,redirect:'manual'});
   void response.body?.cancel().catch(()=>{});if(!response.ok)console.error('line_reply_failed');
  }catch{console.error('line_reply_failed');}}));};
  if(afterResponse)afterResponse(work);else await work();
 }
 return {};
}
