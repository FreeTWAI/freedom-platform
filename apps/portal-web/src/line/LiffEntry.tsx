import {useEffect,useRef,useState,type FormEvent} from 'react';
import {LINE_SDK_SCRIPT} from '../../../../modules/line-channel/constants';
import {BrandPoster} from '../modules/CommunityBrand';

type LiffSdk={init:(options:{liffId:string})=>Promise<void>;isInClient:()=>boolean;getIDToken:()=>string|null};
declare global{interface Window{liff?:LiffSdk}}
type Session={user:{user_id:string};csrf_token:string};
class EntryError extends Error{constructor(public code:string,message:string){super(message);}}
async function request<T>(path:string,body?:unknown,csrf?:string):Promise<T>{
 const response=await fetch('/api/v1'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:{Accept:'application/json',...body===undefined?{}:{'Content-Type':'application/json'},...csrf?{'X-CSRF-Token':csrf}:{}},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await response.json();if(!response.ok)throw new EntryError(typeof data.code==='string'?data.code:'request_failed',typeof data.detail==='string'?data.detail:'目前無法開啟，請稍後再試。');return data as T;
}
export function liffDestination(search:string){
 const params=new URLSearchParams(search),state=params.get('liff.state');
 const to=params.get('to')??(state?new URLSearchParams(state.replace(/^\?/, '')).get('to'):null);
 const places:Record<string,string>={home:'home',explore:'explore',guilds:'guilds',automation:'automation',me:'me',share:'home?line-share=1'};
 return to&&Object.hasOwn(places,to)?places[to]:to&&to.length===43&&/^shares\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(to)?to:'home';
}
async function loadSdk(){
 await new Promise<void>((resolve,reject)=>{
  const script=document.createElement('script');script.src=LINE_SDK_SCRIPT;script.async=true;
  const timer=window.setTimeout(()=>reject(new Error('SDK unavailable')),10000);
  const settle=()=>{clearTimeout(timer);window.liff?resolve():reject(new Error('SDK unavailable'));};
  script.onload=settle;script.onerror=settle;document.head.append(script);
 });
 if(!window.liff)throw new Error('SDK unavailable');return window.liff;
}
type Entry={idToken:string;destination:string;phase:'ready'|'link'|'line-totp'};
async function initialize():Promise<Entry|{phase:'off'|'outside'}>{
 const site=await request<{line_enabled:boolean}>('/site?projection=flags');if(!site.line_enabled)return {phase:'off'};
 const config=await request<{enabled:boolean;liff_id:string}>('/auth/line/config');if(!config.enabled||!config.liff_id)return {phase:'off'};
 const sdk=await loadSdk();await sdk.init({liffId:config.liff_id});
 // LIFF owns the URL until init settles, including its secondary redirect.
 if(!sdk.isInClient())return {phase:'outside'};
 const idToken=sdk.getIDToken();if(!idToken)return {phase:'outside'};
 const destination=liffDestination(window.location.search);
 try{await request<Session>('/auth/line/session',{id_token:idToken});return {idToken,destination,phase:'ready'};}
 catch(error){if(error instanceof EntryError&&error.code==='line_not_linked')return {idToken,destination,phase:'link'};if(error instanceof EntryError&&error.code==='totp_required')return {idToken,destination,phase:'line-totp'};throw error;}
}
export default function LiffEntry(){
 const [phase,setPhase]=useState<'loading'|'off'|'outside'|'link'|'line-totp'|'password-totp'|'ready'|'error'>('loading');
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const entry=useRef<Entry|null>(null),initial=useRef<ReturnType<typeof initialize>|null>(null),locked=useRef(false),live=useRef(false);
 useEffect(()=>{
  live.current=true;let active=true;initial.current??=initialize();
  void initial.current.then(result=>{if(!active)return;if('idToken' in result)entry.current=result;setPhase(result.phase);if(result.phase==='ready')window.location.replace('/#'+result.destination);}).catch(()=>{if(active){setPhase('error');setError('目前無法開啟 LINE 入口，請稍後再試。');}});
  return()=>{active=false;live.current=false;};
 },[]);
 async function submit(event:FormEvent){
  event.preventDefault();if(locked.current||!entry.current)return;locked.current=true;setBusy(true);setError('');
  try{
   if(phase==='line-totp')await request<Session>('/auth/line/session',{id_token:entry.current.idToken,code});
   else{
    const session=await request<Session>('/auth/login',{email,password,...code?{code}:{}});
    if(!live.current)return;
    await request('/me/line/link',{id_token:entry.current.idToken,password},session.csrf_token);
   }
   if(live.current){setPassword('');setCode('');setPhase('ready');window.location.replace('/#'+entry.current.destination);}
  }catch(caught){if(live.current){
   if(caught instanceof EntryError&&caught.code==='totp_required'){setPhase(phase==='line-totp'?'line-totp':'password-totp');setCode('');setError('請輸入驗證器的一次性驗證碼或備援碼。');}
   else setError(caught instanceof EntryError?caught.message:'目前無法連線，請稍後再試。');
  }}finally{locked.current=false;if(live.current)setBusy(false);}
 }
 const form=phase==='link'||phase==='password-totp'||phase==='line-totp';
 return <main className="centered"><section className="card stack login-card" aria-labelledby="line-entry-title"><BrandPoster compact slot="liff"/><h1 id="line-entry-title">LINE 開啟自由工坊</h1>
  {phase==='loading'&&<p role="status">正在連線到 LINE，請稍候…</p>}
  {phase==='ready'&&<p role="status">已登入，正在開啟自由工坊…</p>}
  {phase==='off'&&<p>LINE 入口尚未啟用。</p>}
  {phase==='outside'&&<p>請從 LINE 開啟此入口。</p>}
  {form&&<form className="stack" onSubmit={event=>void submit(event)}>
   {phase!=='line-totp'&&<><p>請登入自由工坊並連結 LINE，之後可直接開啟。</p><label className="field">Email<input type="email" autoComplete="username" required maxLength={200} value={email} onChange={event=>setEmail(event.target.value)} disabled={busy}/></label><label className="field">密碼<input type="password" autoComplete="current-password" required maxLength={200} value={password} onChange={event=>setPassword(event.target.value)} disabled={busy}/></label></>}
   {(phase==='line-totp'||phase==='password-totp')&&<label className="field">驗證碼或備援碼<input autoFocus autoComplete="one-time-code" required maxLength={64} value={code} onChange={event=>setCode(event.target.value)} disabled={busy}/></label>}
   <button className="btn" disabled={busy}>{busy?'處理中…':phase==='link'?'登入並連結 LINE':'驗證並繼續'}</button>
  </form>}
  {error&&<p role="alert" className="banner banner-error">{error}</p>}
  {!form&&<a className="btn btn-secondary" href="/">用瀏覽器開啟自由工坊</a>}
  {phase==='link'&&<a className="btn btn-secondary" href="/">還沒有帳號？開啟自由工坊</a>}
 </section></main>;
}
