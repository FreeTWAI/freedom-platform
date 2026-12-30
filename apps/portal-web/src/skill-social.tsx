// Keep the public reading entry free of React, the API client and member schemas.
type Session=import('./types').SessionPayload;
const loadWidget=()=>import('./skill-social-widget');

// Like the API client, give up after 20 seconds. AbortSignal.any is newer than the
// build target (iOS 16.4), so the caller's signal and the deadline meet here by hand.
async function readSession(signal:AbortSignal):Promise<Session|null>{
  const controller=new AbortController(),stop=()=>controller.abort();
  const timer=setTimeout(stop,20_000);signal.addEventListener('abort',stop,{once:true});
  if(signal.aborted)stop();
  try{
    const response=await fetch('/api/v1/session/optional',{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,headers:{Accept:'application/json'}});
    if(response.status===204||response.status===401){await response.text();return null;}
    if(!response.ok)throw Error('session unavailable');
    const session=await response.json();
    if(session!==null&&(!session?.user?.user_id||!session.csrf_token))throw Error('invalid session');
    return session;
  }finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
}

// Share discovery with the account panel in this document only. The panel may
// finish before the first viewport notification. Consume its read once, and
// discard unclaimed reads when a return event starts a new discovery.
function observeSocial(node:HTMLElement){
  let near=false,paused=false,done=false;
  let pending:AbortController|null=null;
  let shared:Promise<Session|null>|undefined;
  const visible=()=>!paused&&document.visibilityState!=='hidden';
  const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
    for(const entry of entries){near=entry.isIntersecting;if(near)void enhance();}
  },{rootMargin:'300px 0px'});
  async function enhance(){
    if(done||pending||!node.isConnected||!visible())return;
    pending=new AbortController();
    const {signal}=pending;
    const read=shared??=readSession(signal);
    try{
      const session=await read;
      if(shared===read)shared=undefined;
      if(signal.aborted||!node.isConnected||!visible())return;
      if(session){
        const widget=await loadWidget();
        done=widget.enhanceSkillSocial(node,signal,session);
      }else{
        const guest=await import('./skill-social-guest');
        done=guest.enhanceSkillSocial(node,signal);
      }
      if(done){
        observer?.unobserve(node);
        node.removeEventListener('focusin',enhance);
        node.removeEventListener('focusout',blur);
      }
    }catch{/* Keep working server links if discovery or a chunk failed. */}
    finally{
      if(shared===read)shared=undefined;
      pending=null;
      if(signal.aborted&&visible()&&near)void enhance();
    }
  }
  function blur(){queueMicrotask(()=>{if(!node.contains(document.activeElement))void enhance();});}
  function resume(){if(near||node.contains(document.activeElement))void enhance();}
  function cancel(){shared=undefined;pending?.abort();}
  // A book page has one GitHub block; if there were more, only the first shares its read.
  if(!('readSkillSession' in document))Object.assign(document,{readSkillSession(signal:AbortSignal){
    if(done)return readSession(signal);
    if(pending&&shared)return shared;
    // A focus refresh supersedes a session whose chunk is still loading.
    pending?.abort();
    shared=readSession(signal);
    return shared;
  }});
  node.addEventListener('focusin',enhance);
  node.addEventListener('focusout',blur);
  document.addEventListener('visibilitychange',()=>{if(visible())resume();else cancel();});
  window.addEventListener('pagehide',()=>{paused=true;cancel();});
  window.addEventListener('pageshow',()=>{if(paused){paused=false;resume();}});
  // Let both deferred scripts register even when there is no observer.
  function start(){if(observer)observer.observe(node);else{near=true;void enhance();}}
  if(document.readyState==='interactive')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
}
for(const node of document.querySelectorAll<HTMLElement>('[data-skill-social]'))observeSocial(node);

// Imports cannot be cancelled by fetch's signal, so the whole loading sequence
// also observes the deadline. Late imports remain guarded before mounting.
function untilAborted<T>(task:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(new DOMException('Author card request ended','AbortError'));
    if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    task.then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{signal.removeEventListener('abort',abort);reject(error);});
  });
}

// Author cards use the existing public card projection. Read only on a deliberate
// click, clear on close/background, and re-read every time instead of caching ACLs.
for(const opener of document.querySelectorAll<HTMLButtonElement>('[data-skill-author]')){
  const dialog=document.getElementById(opener.getAttribute('aria-controls')??'') as HTMLDialogElement|null;
  const target=dialog?.querySelector<HTMLElement>('[data-author-card]'),closer=dialog?.querySelector<HTMLButtonElement>('[data-author-close]');
  const endpoint=opener.dataset.authorEndpoint??'';
  if(!dialog||!target||!closer||!/^\/api\/v1\/(?:skills\/[a-z0-9-]+|skill-submissions\/[0-9a-f-]{36})\/author-card$/.test(endpoint))continue;
  let generation=0,pending:AbortController|null=null,dispose:(()=>void)|null=null;
  function clear(){generation++;pending?.abort();pending=null;dispose?.();dispose=null;target!.replaceChildren();}
  function close(){clear();dialog!.close();opener.focus();}
  async function read(){
    clear();const current=generation,controller=new AbortController();pending=controller;
    const status=document.createElement('p');status.setAttribute('role','status');status.textContent='正在開啟作者名片…';target!.append(status);
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    try{
      const [response,renderer]=await untilAborted(Promise.all([fetch(endpoint,{credentials:'omit',cache:'no-store',signal:controller.signal}),loadWidget()]),controller.signal);
      if(!response.ok)throw new Error('unavailable');
      const data:unknown=await response.json();
      if(current!==generation||!dialog!.open||document.visibilityState==='hidden')return;
      target!.replaceChildren();const release=await untilAborted(renderer.renderSkillAuthorCards(target!,data,controller.signal),controller.signal);
      if(current!==generation||!dialog!.open){release();return;}dispose=release;
    }catch{
      if(current!==generation||!dialog!.open)return;
      target!.replaceChildren();const error=document.createElement('p');error.setAttribute('role','alert');error.textContent='作者名片暫時無法載入。';
      const retry=document.createElement('button');retry.type='button';retry.textContent='重新載入名片';retry.addEventListener('click',()=>void read());target!.append(error,retry);
    }finally{clearTimeout(timeout);if(pending===controller)pending=null;}
  }
  opener.addEventListener('click',()=>{if(!dialog.open)dialog.showModal();closer.focus();void read();});
  closer.addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',()=>{clear();opener.focus();});
  dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const box=dialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)close();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&dialog.open)close();});
  window.addEventListener('pagehide',()=>{if(dialog.open)close();else clear();});
}
