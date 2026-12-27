import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ApiError,type PortalClient} from '../../api';
import {useLanguage} from '../../language';
import type {SessionPayload} from '../../types';

type Props={
  client:PortalClient;email:string;onEmailChange:(email:string)=>void;registrationEnabled:boolean;
  onPassword:()=>void;onForgot?:()=>void;onComplete:(session:SessionPayload,registered:boolean)=>Promise<void>;
  onPending:(pending:boolean)=>void;notice?:ReactNode;
};

export function EmailCodeForm({client,email,onEmailChange,registrationEnabled,onPassword,onForgot,onComplete,onPending,notice}:Props){
  const {t}=useLanguage();
  const [step,setStep]=useState<'email'|'code'|'totp'|'unverified'>('email');
  const [code,setCode]=useState(''),[totp,setTotp]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState<'send'|'verify'|null>(null);
  const [retryAt,setRetryAt]=useState(0),[expires,setExpires]=useState(0),[now,setNow]=useState(Date.now);
  const field=useRef<HTMLInputElement>(null),request=useRef<AbortController|null>(null);
  const remaining=Math.max(0,Math.ceil((retryAt-now)/1000)),expired=expires>0&&now>=expires;
  useEffect(()=>()=>{
    request.current?.abort();
    onPending(false);
  },[onPending]);
  useEffect(()=>{
    if(expired){setCode('');setTotp('');return;}
    if(!expires)return;
    const tick=()=>setNow(Date.now()),timer=window.setInterval(tick,1000);
    document.addEventListener('visibilitychange',tick);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
  },[expires,expired]);
  useEffect(()=>{if(!busy)field.current?.focus();},[step,busy]);
  function reset(){
    setStep('email');setCode('');setTotp('');setExpires(0);setRetryAt(0);setError('');
  }
  async function submit(send:boolean){
    if(request.current||send&&remaining||!send&&expired)return;
    const controller=new AbortController(),generation=client.sessionGeneration,entry=window.location.href;
    const active=()=>!controller.signal.aborted&&generation===client.sessionGeneration&&entry===window.location.href;
    request.current=controller;setBusy(send?'send':'verify');onPending(true);setError('');
    const address=email.trim().toLowerCase();
    try{
      if(send){
        const result=await client.requestEmailCode(address,controller.signal);
        if(!active())return;
        if(result?.requested!==true)throw new Error();
        const time=Date.now();
        setNow(time);setRetryAt(time+60000);setExpires(time+600000);
        setCode('');setTotp('');setStep('code');
      }else{
        const result=await client.verifyEmailCode(address,code,step==='totp'?totp:undefined,controller.signal);
        if(!active())return;
        if('totp_required' in result){
          if(result.totp_required!==true)throw new Error();
          setStep('totp');setTotp('');return;
        }
        if(result.user?.email?.toLowerCase()!==address||typeof result.registered!=='boolean'||result.needs_display_name!==result.registered)throw new Error();
        await onComplete(result,result.registered);
      }
    }catch(cause){
      if(!active())return;
      const failure=cause instanceof ApiError?cause:null;
      if(!send&&failure?.network){
        const current=await client.getSession().catch(()=>null);
        if(!active())return;
        if(current?.user?.email===address&&current.csrf_token){await onComplete(current,false);return;}
      }
      if(failure?.code==='email_unverified_account'){
        setCode('');setTotp('');setExpires(0);setStep('unverified');setError(failure.detail||failure.message);
      }else if(failure?.code==='invalid_code'){
        setCode('');setTotp('');setStep('code');setError(t('auth.codeInvalid'));
      }else if(failure?.code==='invalid_totp'){
        setTotp('');setError(t('auth.factorInvalid'));
      }else if(failure?.code==='totp_rate_limited')setError(t('auth.factorLimit'));
      else if(failure?.code==='totp_unavailable')setError(t('auth.factorUnavailable'));
      else if(failure?.status===429){
        if(send&&step!=='email')setRetryAt(Date.now()+60000);
        setError(t('auth.codeLimit'));
      }else setError(t(failure?.status===422?'auth.emailInvalid':'auth.codeNetwork'));
    }finally{
      request.current=null;
      if(!controller.signal.aborted){setBusy(null);onPending(false);}
    }
  }
  const unverified=step==='unverified';
  return <form className="stack" onSubmit={event=>{event.preventDefault();if(!unverified)void submit(step==='email');}}>
    {step==='email'?<>
      <label className="field">{t('auth.email')}<input ref={field} type="email" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={200} disabled={!!busy}
        value={email} onChange={e=>onEmailChange(e.target.value)} onInvalid={()=>setError(t('auth.emailInvalid'))}/></label>
      {registrationEnabled&&<p className="field-hint">{t('auth.codeAccount')}</p>}
    </>:!unverified&&<>
      <p className="field-hint">{t(step==='totp'?'auth.codeFactor':'auth.codeHint')}</p>
      {step==='code'?<label className="field">{t('auth.emailCode')}<input key="code" ref={field} type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
        maxLength={6} required disabled={!!busy||expired} value={code} onChange={e=>setCode(e.target.value)}/></label>
      :<label className="field">{t('auth.totpCode')}<input key="totp" ref={field} type="text" autoCapitalize="none" autoComplete="one-time-code" spellCheck={false}
        maxLength={64} required disabled={!!busy||expired} value={totp} onChange={e=>setTotp(e.target.value)}/></label>}
    </>}
    {(error||expired)&&<p role="alert">{expired?t('auth.codeInvalid'):error}</p>}
    {!unverified&&<button className="btn btn-primary" type="submit" disabled={!!busy||expired} aria-busy={!!busy} aria-live="polite">
      {t(busy==='send'?'auth.sendingCode':busy?'auth.pending':step==='email'?'auth.sendCode':'auth.codeContinue')}
    </button>}
    {notice}
    <div className="actions">
      {step!=='email'&&<>
        {!unverified&&<button className="btn btn-secondary btn-small" type="button" disabled={!!busy||remaining>0} onClick={()=>void submit(true)}>{remaining?t('auth.codeWait',{count:remaining}):t('auth.codeResend')}</button>}
        <button className="btn btn-secondary btn-small" type="button" disabled={!!busy} onClick={reset}>{t('auth.switchEmail')}</button>
      </>}
      <button className="btn btn-secondary btn-small" type="button" disabled={!!busy} onClick={onPassword}>{t('auth.usePassword')}</button>
      {unverified&&onForgot&&<button className="btn btn-ghost btn-small" type="button" disabled={!!busy} onClick={onForgot}>{t('auth.forgotButton')}</button>}
    </div>
  </form>;
}
