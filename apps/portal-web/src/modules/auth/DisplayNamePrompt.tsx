import {useEffect,useRef,useState} from 'react';
import type {PortalClient} from '../../api';
import {useLanguage} from '../../language';
import type {SessionPayload} from '../../types';
import {useModuleMutation} from '../shared';

type Account={
  user_id:string;aggregate_version:number;identity_label:string|null;
  contacts:Record<string,{value:string;audiences:string[]}>;
};
export function DisplayNamePrompt({client,session,onDone}:{client:PortalClient;session:SessionPayload;onDone:(next?:SessionPayload)=>void}){
  const {t}=useLanguage();
  const [name,setName]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false);
  const {mutate,lastFailureUnknown}=useModuleMutation(client);
  const operation=useRef<{body:unknown;version:number}|null>(null);
  const live=useRef(false),generation=client.sessionGeneration;
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const current=()=>live.current&&client.sessionGeneration===generation;
  async function save(){
    if(!name.trim()||saving)return;
    setSaving(true);setError('');
    try{
      if(!lastFailureUnknown||!operation.current){
        const account=await client.get<Account>('/me/account');
        if(!current())return;
        if(account.user_id!==session.user.user_id)throw new Error();
        const contacts=Object.fromEntries(Object.entries(account.contacts).map(([key,{value,audiences}])=>
          [key,key==='email'?{audiences}:{value,audiences}]));
        operation.current={body:{nickname:name.trim(),identity_label:account.identity_label,contacts},version:account.aggregate_version};
      }
      const {body,version}=operation.current;
      const result=await mutate<Account>('/me/account',body,version);
      if(!current())return;
      if(!result){setError(t('error.generic'));return;}
      const next=await client.getSession();
      if(!current())return;
      if(next.user.user_id!==session.user.user_id||next.csrf_token!==session.csrf_token)throw new Error();
      onDone(next);
    }catch{if(current())setError(t('error.generic'));}
    finally{if(current())setSaving(false);}
  }
  return <main className="centered"><form className="card stack" onSubmit={event=>{event.preventDefault();void save();}}>
    <h1>{t('auth.chooseName')}</h1>
    <label className="field">{t('auth.nickname')}<input autoFocus autoComplete="nickname" required maxLength={60}
      value={name} disabled={saving||lastFailureUnknown} onChange={event=>setName(event.target.value)}/></label>
    {error&&<p role="alert">{error}</p>}
    <div className="actions">
      <button className="btn btn-primary" disabled={saving||!name.trim()}>{t('auth.nameSave')}</button>
      <button type="button" className="btn btn-secondary btn-small" disabled={saving} onClick={()=>onDone()}>{t('auth.nameSkip')}</button>
    </div>
  </form></main>;
}
