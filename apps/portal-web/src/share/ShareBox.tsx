import {ListingToggle} from './ListingToggle';
import {PolicyLinks} from '../modules/CommunityBrand';
import {SHARE_LINK_TYPES,type ShareLinkType} from '../../../../modules/shares/types';
import {shareKindLabel} from './share-labels';
import {Suspense,lazy,useCallback,useEffect,useId,useRef,useState,type MutableRefObject} from 'react';
import {ApiError,type PortalClient} from '../api';
import type {ShareTarget} from './share-targets';
import {portalHash,resolvePortalRoute} from '../portal-route';
import {normalizeShareUrl} from '../../../../packages/shared/share-url';
import {installShareComposer,openShareComposer,type ShareComposeRequest,type ShareComposeResult} from './share-port';
import './share.css';
const EventComposer=lazy(()=>import('./EventComposer').then(m=>({default:m.EventComposer})));
type Preview={kind:string;title:string;url:string;description:string;original_author:string|null};
type NoteReceipt={post_id:string;share_id:string;title?:string};
type Pending={key:string;body:object;source?:ShareComposeRequest['source'];note?:NoteReceipt;outcomeUncertain?:boolean};
// Structured server failures are not proof that a mutating request did nothing.
function refusedBeforeEffect(e:unknown):e is ApiError{
  return e instanceof ApiError&&e.definitiveResponse&&!e.network&&[400,401,403,413,415,422,429].includes(e.status);
}
type Props={listingEnabled?:boolean;client:PortalClient;userId:string;onChoose:(target:ShareTarget)=>void;disabled?:boolean;primary?:boolean;storesEnabled?:boolean};
export function ShareBoxLauncher({listingEnabled=false,client,userId,onChoose,disabled=false,primary=false,storesEnabled=false}:Props){
  const [interrupted,setInterrupted]=useState(false);
  const [request,setRequest]=useState<ShareComposeRequest|null>(null),finish=useRef<((r:ShareComposeResult)=>void)|null>(null),trigger=useRef<HTMLButtonElement>(null);
  const operation=useRef<Pending|null>(null),publishInFlight=useRef(false),retainedImage=useRef<Blob|undefined>(undefined),retainedMode=useRef<'link'|'post'>('link');
  const [retainedLinkType,setRetainedLinkType]=useState<ShareLinkType|undefined>(()=>{
    try{const stored=sessionStorage.getItem(`share-link-type:${userId}`);return SHARE_LINK_TYPES.find(type=>type===stored);}catch{return undefined;}
  });
  function retainLinkType(type:ShareLinkType|undefined){
    setRetainedLinkType(type);
    try{if(type)sessionStorage.setItem(`share-link-type:${userId}`,type);else sessionStorage.removeItem(`share-link-type:${userId}`);}catch{}
  }
  const [draft,setDraft]=useState(()=>{try{return sessionStorage.getItem(`share-draft:${userId}`)??'';}catch{return '';}});
  const [listed,setListed]=useState(()=>{try{return sessionStorage.getItem(`share-listed:${userId}`)!=='false';}catch{return true;}});
  function retainListed(value:boolean){
    setListed(value);
    try{sessionStorage.setItem(`share-listed:${userId}`,String(value));}catch{}
  }
  const [manualTitle,setManualTitle]=useState(()=>{try{return sessionStorage.getItem(`share-title:${userId}`)??'';}catch{return '';}});
  useEffect(()=>installShareComposer((r,resolve)=>{
    const original=operation.current?.source;
    if(publishInFlight.current){resolve({status:'cancelled'});return;}
    // Tool identity is not game-result identity: Arcade can send several distinct results from the same source.
    if(operation.current&&r.source){setInterrupted(true);resolve({status:'cancelled'});return;}
    setInterrupted(false);
    finish.current?.({status:'cancelled'});finish.current=resolve;setRequest(original?{...r,source:original}:r);if(!operation.current){if(r.url||r.text){retainListed(true);setDraft(r.url??r.text??'');}if(r.image)retainedImage.current=r.image;if(r.text||r.url||r.image)retainedMode.current=(r.text||r.image)&&!r.url?'post':'link';}}),[]);
  useEffect(()=>()=>{finish.current?.({status:'cancelled'});finish.current=null;},[]);
  function done(result:ShareComposeResult){finish.current?.(result);finish.current=null;setRequest(null);trigger.current?.focus();if(result.status==='published'){retainListed(true);setInterrupted(false);operation.current=null;retainedImage.current=undefined;setDraft('');setManualTitle('');retainLinkType(undefined);try{sessionStorage.removeItem(`share-draft:${userId}`);sessionStorage.removeItem(`share-title:${userId}`);}catch{}if(!request?.source&&resolvePortalRoute(window.location.hash).place==='home'&&result.share_id){window.dispatchEvent(new CustomEvent('freedom-share-published',{detail:{shareId:result.share_id,url:result.url,title:result.title,kind:result.kind}}));}else if(result.url&&!request?.source){if(result.url.startsWith('/events/'))window.location.assign(result.url);else window.location.hash=result.url.replace(/^\/+#/,'#');}}}
  return <><button ref={trigger} className={primary?'btn btn-primary':'btn btn-secondary'} disabled={disabled} aria-label="分享或提交" aria-haspopup="dialog" aria-expanded={request!==null} onClick={()=>void openShareComposer()}>＋分享</button>
    {interrupted&&<span role="status">還有一筆分享待確認，請先從「分享或提交」接續，再分享新的成果。</span>}
    {request&&<ShareBox listingEnabled={listingEnabled} listed={listed} onListed={retainListed} pending={operation} publishInFlight={publishInFlight} retainedImage={retainedImage} retainedMode={retainedMode} initialLinkType={retainedLinkType} onLinkTypeChange={retainLinkType} client={client} request={request} value={draft} manualTitle={manualTitle} onTitleChange={v=>{setManualTitle(v);try{sessionStorage.setItem(`share-title:${userId}`,v);}catch{}}} onChange={v=>{setDraft(v);setManualTitle('');try{sessionStorage.setItem(`share-draft:${userId}`,v);sessionStorage.removeItem(`share-title:${userId}`);}catch{/* Memory draft remains. */}}} onDone={done} onChoose={onChoose} storesEnabled={storesEnabled}/>}
  </>;
}
export function ShareBox({listingEnabled,listed,onListed,pending,publishInFlight:hostInFlight,retainedImage,retainedMode,initialLinkType,onLinkTypeChange,client,request,value,manualTitle,onTitleChange,onChange,onDone,onChoose,storesEnabled}:{listingEnabled?:boolean;listed?:boolean;onListed?:(value:boolean)=>void;pending:MutableRefObject<Pending|null>;publishInFlight?:MutableRefObject<boolean>;retainedImage:MutableRefObject<Blob|undefined>;retainedMode:MutableRefObject<'link'|'post'>;initialLinkType:ShareLinkType|undefined;onLinkTypeChange:(type:ShareLinkType|undefined)=>void;client:PortalClient;request:ShareComposeRequest;value:string;manualTitle:string;onTitleChange:(v:string)=>void;onChange:(v:string)=>void;onDone:(r:ShareComposeResult)=>void;onChoose:(t:ShareTarget)=>void;storesEnabled:boolean}){
  const localInFlight=useRef(false),publishInFlight=hostInFlight??localInFlight;
  const dialog=useRef<HTMLDialogElement>(null),inputRef=useRef<HTMLTextAreaElement>(null),id=useId(),generation=client.sessionGeneration;
  const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[more,setMore]=useState(false),[eventMode,setEventMode]=useState(request.kind==='event');
  const [image,setImage]=useState<Blob|undefined>(retainedImage.current??request.image),[mode,setMode]=useState<'link'|'post'>(retainedMode.current);
  const [linkType,setLinkType]=useState<ShareLinkType|undefined>(request.link_type??initialLinkType);
  const typedLink=linkType&&!linkScope(value).repo?{kind:'link',link_type:linkType}:{};
  const showListing=listingEnabled&&mode==='link'&&request.kind!=='event';
  const [manual,setManual]=useState(false),[retry,setRetry]=useState<'preview'|'publish'|null>(null),[attempt,setAttempt]=useState(0);
  const sequence=useRef(0),live=useRef(true);
  useEffect(()=>{
    const input=inputRef.current;
    if(!more&&!eventMode&&input&&input.ownerDocument?.activeElement!==input)input.focus();
  },[mode,more,eventMode]);
  const attachDialog=useCallback((el:HTMLDialogElement|null)=>{
    dialog.current=el;
    if(!el||el.open)return;
    const input=inputRef.current;
    if(input)input.autofocus=true;
    el.showModal?.();
    // Keep an explicit focus in the tap gesture for mobile keyboards.
    if(input&&window.navigator?.maxTouchPoints)input.focus();
  },[]);
  useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++;};},[]);
  const current=()=>live.current&&generation===client.sessionGeneration;
  function finish(result:ShareComposeResult){dialog.current?.close();onDone(result);}
  function close(){if(publishInFlight.current)return;finish({status:'cancelled'});}
  function editor(target:ShareTarget){if(publishInFlight.current)return;finish({status:'cancelled'});onChoose(target);}
  function keepPublishedNote(key:string){
    const p=pending.current;
    if(!current()||publishInFlight.current||p?.key!==key||!p.note||!p.source)return;
    // The user chose to keep the existing note without any more attribution requests.
    pending.current=null;
    finish({status:'published',share_id:p.note.share_id,url:`/#shares/${p.note.share_id}`,title:p.note.title||preview?.title,kind:'post'});
  }
  function linkScope(raw:string){
    const normalized=normalizeShareUrl(raw.trim());
    return {normalized,repo:request.kind==='repository'||(normalized.ok&&['github.com','www.github.com'].includes(normalized.host))};
  }
  function gitHubRetryable(e:unknown){
    return e instanceof ApiError&&(e.status===0||e.status>=500||['github_unavailable','github_rate_limited','github_read_budget','github_token_rejected','github_invalid_response'].includes(e.code??''));
  }
  useEffect(()=>{
    setManual(false);setRetry(null);
    if(mode==='post'){setPreview(value.trim()?{kind:'post',title:value.slice(0,80),url:'',description:'同社群會員可見',original_author:null}:null);return;}
    setPreview(null);setError('');const seq=++sequence.current;
    if(!/^https:\/\//i.test(value.trim()))return;
    try{if(!linkType&&/(^|\.)(accupass\.com|meetup\.com|eventbrite\.com|lu\.ma|luma\.com)$/.test(new URL(value.trim()).hostname)){setEventMode(true);return;}}catch{}
    const timer=setTimeout(()=>{void client.post<Preview>('/shares/preview',{url:value.trim(),...(['repository','link','event'].includes(request.kind??'')?{kind:request.kind}:{}),...typedLink},{idempotencyKey:crypto.randomUUID()}).then(p=>{if(current()&&sequence.current===seq){if(p.kind==='event')setEventMode(true);else setPreview(p);}},e=>{if(current()&&sequence.current===seq){const {normalized,repo}=linkScope(value);if(repo&&gitHubRetryable(e)){setError('GitHub 暫時無法確認，請再試一次。');setRetry('preview');}else if(!repo&&normalized.ok&&e instanceof ApiError&&(e.network||e.status===0||e.status>=500)){
      setError(e.message);setRetry('preview');
    }else if(!repo&&normalized.ok&&e instanceof ApiError&&e.status===422&&!['invalid_share_url','validation_failed'].includes(e.code??'')){setError('無法讀取預覽，填入標題即可分享。');setManual(true);}else{setError(e instanceof Error?e.message:'無法讀取連結。');}}});},400);
    return()=>{clearTimeout(timer);sequence.current++;};
  },[value,mode,attempt,linkType]);
  async function publish(){
    if((!preview&&!(manual&&manualTitle.trim()))||publishInFlight.current)return;if(image&&(image.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(image.type))){setError('圖片限 2 MB 的 PNG、JPEG 或 WebP。');return;}if(mode==='link'&&image){setError('附圖請選貼文。');return;}publishInFlight.current=true;setBusy(true);setError('');setRetry(null);
    try{
      if(!pending.current)pending.current={key:crypto.randomUUID(),...(request.source?{source:{...request.source}}:{}),body:mode==='post'?{text:value.trim()}:{url:value.trim(),...(['repository','link','event'].includes(request.kind??'')?{kind:request.kind}:{}),...typedLink,...(showListing?{public_listed:listed}:{}),...(manual?{manual_title:manualTitle.trim()}:{}),...(request.text&&request.url?{text:request.text}:{})}};
      const p=pending.current;
      let result:{share_id:string;url:string;title?:string;kind?:string};
      if(mode==='post'){
        let post=p.note;
        if(!post){
          let attached:unknown;
          if(image){const bytes=new Uint8Array(await image.arrayBuffer());let binary='';for(const b of bytes)binary+=String.fromCharCode(b);attached={mime_type:image.type,data_base64:btoa(binary)};}
          if(!current())return;
          try{
            const response=await client.post<{post_id:string;share_id?:string;title?:string}>('/social-posts/notes',{...p.body,...(attached?{image:attached}:{})},{idempotencyKey:p.key});
            if(!response?.post_id||!response.share_id)throw Error('發布失敗，請重試。');
            post={...response,share_id:response.share_id};
            // The note already exists. Retry only its attribution if that second command fails.
            p.note=post;
          }catch(e){
            // A later refusal cannot resolve whether an earlier attempt committed.
            if(!refusedBeforeEffect(e))p.outcomeUncertain=true;
            throw e;
          }
        }
        // Publishing the note already made its share. A share opened from a guild tool also names the
        // tool as its source: endorsing the same share again records it (no second credit).
        if(!current())return;
        result=p.source
          ?{...await client.post<{share_id:string;url:string}>('/shares',{kind:'post',ref_id:post.post_id,source:p.source},{idempotencyKey:p.key+'-share'}),title:post.title,kind:'post'}
          :{share_id:post.share_id,url:`/#shares/${post.share_id}`,title:post.title,kind:'post'};
      }else{
        try{result=await client.post<{share_id:string;url:string;title?:string;kind?:string}>('/shares',{...p.body,...(p.source?{source:p.source}:{})},{idempotencyKey:p.key+'-share'});}catch(e){if(!refusedBeforeEffect(e))p.outcomeUncertain=true;throw e;}
      }
      const resolvedTitle=result.title||(manual?manualTitle.trim():preview?.title);
      const resolvedKind=result.kind||(mode==='post'?'post':(preview?.kind??(linkScope(value).repo||request.kind==='repository'?'repository':'link')));
      if(current()){pending.current=null;finish({status:'published',...result,title:resolvedTitle,kind:resolvedKind});}
    }catch(e){if(current()){const {repo}=linkScope(value);if(pending.current?.note){setError('貼文已發布，遊戲來源尚未確認。');}else if(repo&&gitHubRetryable(e)){setError('GitHub 暫時無法確認，請再試一次。');setRetry('publish');}else setError(e instanceof Error?e.message:'發布失敗，請重試。');if(refusedBeforeEffect(e)&&!pending.current?.note&&!pending.current?.outcomeUncertain)pending.current=null;}}
    finally{publishInFlight.current=false;if(current())setBusy(false);}
  }
  const confirmedGuildNote=pending.current?.note&&pending.current.source?pending.current:null;
  return <dialog ref={attachDialog} className="share-box" aria-labelledby={id} onCancel={e=>{e.preventDefault();close();}}>
    <header><h2 id={id}>分享</h2><button className="btn btn-ghost btn-small" onClick={close} disabled={busy}>關閉</button></header>
    <div className="share-chips" aria-label="分享種類">
      <button className="btn btn-secondary btn-small" aria-pressed={!more&&!eventMode&&mode==='link'} disabled={busy||!!pending.current} onClick={()=>{setMore(false);setEventMode(false);setMode('link');retainedMode.current='link';}}>網址</button>
      <button className="btn btn-secondary btn-small" aria-pressed={!more&&!eventMode&&mode==='post'} disabled={busy||!!pending.current} onClick={()=>{setMore(false);setEventMode(false);setMode('post');retainedMode.current='post';}}>貼文</button>
      <button className="btn btn-secondary btn-small" aria-pressed={!more&&eventMode} disabled={busy||!!pending.current} onClick={()=>{setMore(false);setEventMode(true);}}>活動</button>
      <button className="btn btn-secondary btn-small" disabled={busy} onClick={()=>setMore(!more)} aria-expanded={more}>更多</button>
    </div>
    {more?<div className="share-options">
      <a className="btn btn-secondary btn-small" href={portalHash('showcase')} onClick={()=>finish({status:'cancelled'})}>作品</a>
      <a className="btn btn-secondary btn-small" href={portalHash('services')} onClick={()=>finish({status:'cancelled'})}>服務</a>
      {storesEnabled&&<><button className="btn btn-secondary btn-small" onClick={()=>editor('product-store')}>刊登商品</button><button className="btn btn-secondary btn-small" onClick={()=>editor('product-supply')}>供貨</button></>}
      <button className="btn btn-secondary btn-small" onClick={()=>editor('product')}>上傳商品</button>
      <button className="btn btn-secondary btn-small" onClick={()=>editor('product-start')}>準備商品</button>
      <button className="btn btn-secondary btn-small" onClick={()=>editor('resource')}>開源投稿</button>
      <button className="btn btn-secondary btn-small" onClick={()=>editor('collaborate')}>找人合作</button><button className="btn btn-secondary btn-small" onClick={()=>editor('cocreate')}>共創邀請</button>
    </div>:eventMode?<Suspense fallback={<p className="muted" role="status">載入中…</p>}><EventComposer client={client} onDone={finish} initialUrl={value}/></Suspense>:<>
      <label htmlFor={id+'-input'}>{mode==='link'?'貼上連結':'內容'}</label>
      <textarea ref={inputRef} id={id+'-input'} value={value} maxLength={mode==='post'?2000:2048} disabled={busy||!!pending.current} onChange={e=>onChange(e.target.value)} placeholder={mode==='link'?'https://github.com/…':'分享近況'} rows={3}/>
      {mode==='link'&&!linkScope(value).repo&&<><label htmlFor={id+'-type'}>連結類型</label><select id={id+'-type'} value={linkType??''} disabled={busy||!!pending.current} onChange={e=>{const next=SHARE_LINK_TYPES.find(type=>type===e.target.value);setLinkType(next);onLinkTypeChange(next);}}><option value="">{shareKindLabel.link}</option>{SHARE_LINK_TYPES.map(type=><option key={type} value={type}>{shareKindLabel[type]}</option>)}</select></>}
      {mode==='post'&&<label className="share-image">圖片<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy||!!pending.current} onChange={e=>{const file=e.target.files?.[0];setImage(file);retainedImage.current=file;}}/></label>}
      <PolicyLinks context="share"/>
      {preview&&<article className="card share-preview"><strong>{preview.title}</strong>{mode==='link'&&<small> · 公開</small>}<p>{preview.description}</p>{preview.original_author&&<small>原作帳號：{preview.original_author}</small>}</article>}
      {error&&<div className="share-error"><p role="alert">{error}</p>{retry&&<button type="button" className="btn btn-secondary btn-small" onClick={()=>retry==='preview'?setAttempt(n=>n+1):void publish()}>再試一次</button>}</div>}
      {showListing&&onListed&&<ListingToggle creating checked={listed!==false} disabled={busy||!!pending.current} onChange={onListed}/>}
      {manual&&<div className="share-manual-title"><label>分享標題<input value={manualTitle} maxLength={120} disabled={busy||!!pending.current} onChange={e=>onTitleChange(e.target.value)}/></label></div>}
      <button className="btn btn-primary" disabled={(!preview&&!(manual&&manualTitle.trim()))||busy||retry!==null} onClick={()=>void publish()}>{busy?(confirmedGuildNote?'補記中…':'發布中…'):confirmedGuildNote?'重試補記來源':'發布'}</button>
      {confirmedGuildNote&&<button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={()=>keepPublishedNote(confirmedGuildNote.key)}>保留貼文，不再補記來源</button>}
    </>}
  </dialog>;
}
