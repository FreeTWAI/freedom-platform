import { memo, useCallback, useRef, useState, type ReactNode } from 'react';
import { publicObjectWallSchema, type PublicObjectWall as WallData } from '../../../../packages/shared/community-discovery';
import { formatEventTime } from '../../../../packages/shared/event-time';
import { useLanguage } from '../language';
import { shareKindLabel } from '../share/share-labels';
import { useDiscoveryRefresh } from './PublicDiscovery';
import { PolicyLinks } from './CommunityBrand';

function useWallPage(onDisabled:()=>void){
  // Only the initial read has no settled result. A failed first page is null.
  const [data,setData]=useState<WallData|null>();
  const [loading,setLoading]=useState(true);
  const request=useRef<AbortController|null>(null);
  const boundary=useRef<string|null>(null);
  const cancel=useCallback(()=>{
    request.current?.abort();
    request.current=null;
  },[]);
  const read=useCallback(async(cursor:string|null,commit:(page:WallData|null)=>void)=>{
    cancel();
    const controller=new AbortController();
    request.current=controller;
    const timer=window.setTimeout(()=>controller.abort(),10_000);
    let page:WallData|null=null;
    try{
      const response=await fetch('/api/v1/public/community-discovery/wall'+(cursor?'?cursor='+cursor:''),{
        cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,
      });
      if(request.current!==controller)return;
      if(response.status===404)onDisabled();
      if(response.ok){
        page=publicObjectWallSchema.parse(await response.json());
        page.shares.items=[...new Map(page.shares.items.map(item=>[item.path,item])).values()];
      }
    }catch{ /* A failed read has no replacement page. */ }
    finally{window.clearTimeout(timer);}
    // Timeout still owns the request. Supersession and cleanup revoke ownership.
    if(request.current!==controller)return;
    request.current=null;
    commit(controller.signal.aborted?null:page);
    setLoading(false);
  },[cancel,onDisabled]);
  const load=useCallback((cursor:string|null)=>{
    boundary.current=cursor;
    setLoading(true);
    setData(old=>cursor&&old?{...old,shares:{state:'unavailable',items:[],next_cursor:null}}:null);
    void read(cursor,page=>{
      if(page)setData(old=>cursor&&old?{...old,shares:page.shares}:page);
    });
  },[read]);
  const revalidate=useCallback(()=>{
    if(boundary.current||request.current)return;
    void read(null,page=>setData(old=>page??old??null));
  },[read]);
  useDiscoveryRefresh(revalidate,cancel);
  return {data,loading,load,cursor:boundary.current};
}

function WallSection({title,loading,section,retry,children,compact=false}:{
  title:string;loading:boolean;section?:{state:string;items:unknown[]}|null;retry:()=>void;children:ReactNode;compact?:boolean;
}){
  const {t}=useLanguage();
  const [expanded,setExpanded]=useState(false);
  return <section aria-label={title} aria-busy={loading} className="wall-section">
    <h2>{title}</h2>
    {loading?<p role="status">{t('wall.loading')}</p>:section?.state!=='ready'?
      <div><p role="status">{t('wall.unavailable')}</p><button className="btn btn-small btn-secondary" onClick={retry}>{t('feedback.retry')}</button></div>:
      !section.items.length?<p className="muted">{t('wall.empty')}</p>:<>
        <div className={compact&&!expanded?'wall-grid wall-compact':'wall-grid'}>{children}</div>
        {compact&&!expanded&&section.items.length>2&&<button className="btn btn-small btn-secondary wall-expand" onClick={()=>setExpanded(true)}>{t('wall.all')}</button>}
      </>}
  </section>;
}

export function PublicObjectWall({onDisabled,children}:{onDisabled:()=>void;children?:ReactNode}){
  const {t}=useLanguage();
  const page=useWallPage(onDisabled);
  if(page.data===undefined)return <p role="status">{t('wall.loading')}</p>;
  return <><WallListing {...page}/>{children}</>;
}

const WallListing=memo(function WallListing({data,loading,load,cursor}:ReturnType<typeof useWallPage>){
  const {language,t}=useLanguage();
  const retry=()=>load(null);
  const date=(value:string)=>new Date(value).toLocaleString(language,{dateStyle:'medium',timeStyle:'short'});
  const list=useRef<HTMLDivElement>(null);
  function next(){
    if(!data?.shares.next_cursor)return;
    load(data.shares.next_cursor);
    list.current?.focus();
  }
  return <>
    <WallSection compact title={t('wall.events')} loading={loading&&!cursor} section={data?.events} retry={retry}>
      {data?.events?.items.map(event=><article className="wall-item" key={event.path}>
        <time dateTime={event.starts_at}>{formatEventTime(event.starts_at)}</time>
        <h3><a href={event.path}>{event.title}</a></h3>
      </article>)}
    </WallSection>
    <WallSection compact title={t('wall.books')} loading={loading&&!cursor} section={data?.repositories} retry={retry}>
      {data?.repositories?.items.map(book=><article className="wall-item" key={book.path}>
        <span>{book.guild_name}</span><h3><a href={book.path}>{book.title}</a></h3><span>{book.repository}</span>
      </article>)}
    </WallSection>
    <div ref={list} tabIndex={-1}>
      <WallSection title={t('wall.shares')} loading={loading} section={data?.shares} retry={()=>load(cursor)}>
        {data?.shares.items.map(item=><article className="wall-item" key={item.path}>
          <span>{shareKindLabel[item.object_type]}{item.domain&&' · '+item.domain}</span>
          <h3><a href={item.path}>{item.title}</a></h3>
          <span>{t('wall.leader',{name:item.leader_name})}</span>
          <span>{t('wall.counts',{members:item.member_count,topics:item.topic_count,shares:item.reshare_count})}</span>
          <time dateTime={item.created_at}>{date(item.created_at)}</time>
          <a className="btn btn-small btn-secondary" href={'/#shares/'+item.path.slice(3)}>{t('wall.participate')}</a>
        </article>)}
      </WallSection>
      {data?.shares.next_cursor&&<button className="btn btn-small btn-secondary" onClick={next}>{t('wall.next')}</button>}
    </div>
  </>;
});

export function GuestWallHome({brand,tools,form,more,purpose,links,joinLabel,pending,onOpen,onDisabled}:{
  brand:ReactNode;tools:ReactNode;form:ReactNode;more:ReactNode;purpose:ReactNode;links:ReactNode;
  joinLabel?:string;pending:boolean;onOpen:(mode:'login'|'register')=>void;onDisabled:()=>void;
}){
  const {t}=useLanguage();
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement|null>(null);
  function show(button:HTMLButtonElement,mode:'login'|'register'){
    trigger.current=button;
    setOpen(true);
    onOpen(mode);
  }
  function close(){
    if(pending)return;
    setOpen(false);
    trigger.current?.focus();
  }
  return <main className="guest-wall" onKeyDown={event=>{if(open&&event.key==='Escape')close();}}>
    <header className="wall-header">
      {brand}
      <div className="wall-auth">
        <button type="button" className="btn btn-small btn-secondary" aria-expanded={open} aria-controls="wall-login"
          disabled={pending} onClick={e=>show(e.currentTarget,'login')}>{t('auth.login')}</button>
        {joinLabel&&<button type="button" className="btn btn-primary" aria-expanded={open} aria-controls="wall-login"
          disabled={pending} onClick={e=>show(e.currentTarget,'register')}>{joinLabel}</button>}
      </div>
      {tools}
    </header>
    <h1>{t('auth.headline')}</h1>
    {open&&<div id="wall-login"><button type="button" className="btn btn-small btn-secondary" disabled={pending} onClick={close}>{t('wall.close')}</button>{form}</div>}
    <PublicObjectWall onDisabled={onDisabled}>
      {purpose}
      {more}
      <div className="wall-footer">{links}<nav><PolicyLinks context="footer"/></nav></div>
    </PublicObjectWall>
  </main>;
}
