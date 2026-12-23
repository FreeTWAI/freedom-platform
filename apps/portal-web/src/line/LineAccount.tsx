import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {PortalClient} from '../api';
type LineStatus={enabled:boolean;linked:boolean;identity_id:string|null};
export function LineAccount({client,hasPassword}:{client:PortalClient;hasPassword:boolean}){
 const [status,setStatus]=useState<LineStatus|null>(null),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const live=useRef(false),locked=useRef(false),generation=client.sessionGeneration;
 useEffect(()=>{let active=true;live.current=true;setStatus(null);setPassword('');
  void client.get<{line_enabled:boolean}>('/site',{suppressConsole:true}).then(async site=>{if(site.line_enabled){const value=await client.get<LineStatus>('/me/line',{suppressConsole:true});if(active&&generation===client.sessionGeneration)setStatus(value);}}).catch(()=>{});
  return()=>{active=false;live.current=false;};
 },[client,generation]);
 async function unlink(event:FormEvent){event.preventDefault();if(locked.current||!status?.identity_id)return;locked.current=true;setBusy(true);setError('');
  try{await client.post('/me/line/unlink',{password,identity_id:status.identity_id},{skipAuthHandler:true,suppressConsole:true});const fresh=await client.get<LineStatus>('/me/line',{suppressConsole:true});if(live.current&&generation===client.sessionGeneration)setStatus(fresh);}
  catch{if(live.current&&generation===client.sessionGeneration)setError('解除連結尚未確認，請檢查目前密碼並重新讀取。');}
  finally{locked.current=false;if(live.current&&generation===client.sessionGeneration){setBusy(false);setPassword('');}}
 }
 if(!status?.enabled)return null;
 return <section className="card stack" aria-labelledby="line-account-title"><h3 id="line-account-title">LINE 登入</h3><p>{status.linked?'已連結 LINE':'尚未連結 LINE，請從 LINE 的自由工坊入口登入並連結。'}</p>
  {status.linked&&(hasPassword?<form className="stack" onSubmit={event=>void unlink(event)}><label className="field">目前工坊密碼<input type="password" autoComplete="current-password" required maxLength={200} value={password} onChange={event=>setPassword(event.target.value)} disabled={busy}/></label><div className="actions"><button className="btn btn-secondary btn-small" disabled={busy}>{busy?'處理中…':'解除連結'}</button></div></form>:<p>請先設定工坊密碼，再解除 LINE 連結。</p>)}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
