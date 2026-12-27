import {useCallback,useEffect,useRef,useState} from 'react';
import type {ShareListingPromptData} from '../../../../packages/shared/community-discovery';
import {ApiError,type PortalClient} from '../api';
import {useLanguage} from '../language';
import {ListingToggle} from './ListingToggle';
import {PolicyLinks} from '../modules/CommunityBrand';

type Listing={public_listed:boolean;can_list:boolean;visible:boolean};
type Write={body:object;idempotencyKey:string};

// Reads from the current session only. A later read must never overwrite a newer write.
function useListing<T,Result=T>(client:PortalClient,path:string){
  const [data,setData]=useState<T|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const retry=useRef<Write|null>(null),writing=useRef(false),version=useRef(0);
  const generation=client.sessionGeneration;
  const current=useCallback((id:number)=>generation===client.sessionGeneration&&version.current===id,[client,generation]);
  const read=useCallback(async()=>{
    if(writing.current||client.sessionGeneration!==generation)return;
    const id=++version.current;
    setBusy(true);
    try{
      const result=await client.get<T>(path);
      if(current(id)){setData(result);setFailed(false);}
    }catch(error){
      if(current(id)){
        setData(null);
        setFailed(!(error instanceof ApiError&&error.status===404));
      }
    }finally{if(current(id))setBusy(false);}
  },[path,client,current,generation]);
  useEffect(()=>{
    void read();
    window.addEventListener('focus',read);
    window.addEventListener('pageshow',read);
    return ()=>{version.current++;window.removeEventListener('focus',read);window.removeEventListener('pageshow',read);};
  },[read]);

  async function save(body:object,success:(value:Result)=>void){
    if(writing.current||generation!==client.sessionGeneration)return;
    const id=++version.current;
    const command=retry.current??{body,idempotencyKey:crypto.randomUUID()};
    writing.current=true;
    setBusy(true);setFailed(false);
    try{
      const result=await client.post<Result>(path,command.body,{idempotencyKey:command.idempotencyKey});
      if(!current(id))return;
      retry.current=null;
      success(result);
    }catch(error){
      if(!current(id))return;
      writing.current=false;
      retry.current=error instanceof ApiError&&error.definitiveResponse?null:command;
      await read();
      if(generation===client.sessionGeneration&&version.current===id+1&&
         !(error instanceof ApiError&&[404,409].includes(error.status)))setFailed(true);
    }finally{
      writing.current=false;
      if(current(id))setBusy(false);
    }
  }
  return {data,setData,busy,failed,save,read,retry:retry.current};
}

export function ShareListingControl({client,id}:{client:PortalClient;id:string}){
  const {t}=useLanguage();
  const {data,setData,busy,failed,save,read,retry}=useListing<Listing>(client,`/shares/${id}/listing`);
  if(!data&&!failed)return null;
  return <div aria-busy={busy}>
    {data&&<><ListingToggle checked={data.public_listed} disabled={busy||Boolean(retry)||(!data.can_list&&!data.public_listed)}
      onChange={public_listed=>void save({public_listed},setData)}/>
      <p role="status">{t(data.visible?'listing.visible':'listing.hidden')}</p><PolicyLinks context="share"/></>}
    {(failed||retry)&&<button className="btn btn-small btn-secondary" disabled={busy} onClick={()=>retry?save(retry.body,setData):read()}>{t('feedback.retry')}</button>}
  </div>;
}

export function ShareListingPrompt({client}:{client:PortalClient}){
  const {language,t}=useLanguage();
  const {data,busy,failed,save,read,retry}=useListing<ShareListingPromptData,{decided:true;listed_count:number}>(client,'/me/share-listing');
  const [saved,setSaved]=useState(false);
  const card=useRef<HTMLElement>(null);
  function finish(){
    const next=card.current?.parentElement?.querySelector<HTMLElement>('.home-timeline');
    setSaved(true);
    if(next){next.tabIndex=-1;next.focus({preventScroll:true});}
  }
  if(saved)return <p role="status">{t('listing.saved')}</p>;
  if(!data?.pending_count&&!failed)return null;
  const titles=data?.pending_titles?.length?new Intl.ListFormat(language).format(data.pending_titles):'';
  return <section className="card listing-prompt" ref={card} aria-busy={busy}>
    {data&&data.pending_count>0&&<>
      <h2>{t('listing.prompt',{count:data.pending_count})}</h2>
      {titles&&<p>{data.pending_count>data.pending_titles.length?t('listing.sample',{titles,count:data.pending_count}):titles}</p>}
      <p>{t('listing.explain')}</p>
      <div className="actions">
        <button className="btn btn-small btn-secondary" disabled={busy||Boolean(retry)}
          onClick={()=>save({decision:'list_all',snapshot:data.snapshot},finish)}>{t('listing.all')}</button>
        <button className="btn btn-small btn-secondary" disabled={busy||Boolean(retry)}
          onClick={()=>save({decision:'later'},finish)}>{t('listing.later')}</button>
      </div>
    </>}
    {failed&&<p role="status">{t('wall.unavailable')}</p>}
    {(failed||retry)&&<button className="btn btn-small btn-secondary" disabled={busy} onClick={()=>retry?save(retry.body,finish):read()}>{t('feedback.retry')}</button>}
  </section>;
}
