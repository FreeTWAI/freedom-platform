import {useCallback,useEffect,useRef,useState} from 'react';
import {ApiError,type PortalClient} from '../api';

type Ref={kind:'work'|'skill_book'|'squad_outcome';id:string;title?:string;path?:string;author?:{user_id:string|null;display_name:string}|null;unavailable?:boolean;audience?:string};
type Outcome={outcome_id:string;event_id:string;title:string;summary:string;audience:'public'|'community'|'guild';state:'draft'|'published'|'withdrawn';aggregate_version:number;author:{user_id:string;display_name:string};refs:Ref[];media_ids:string[]};
const names={work:'社群作品',skill_book:'技能書',squad_outcome:'小隊成果'};
const key=(ref:Ref)=>`${ref.kind}/${ref.id}`;
const message=(reason:unknown)=>reason instanceof Error?reason.message:'這次未能完成，請重新載入後再試。';

export function EventOutcomes({client,eventId,onBindingChange,onChanged}:{client:PortalClient;eventId:string;onBindingChange:(id:string|null)=>void;onChanged:()=>Promise<void>}){
 const [items,setItems]=useState<Outcome[]>([]);
 const [editor,setEditor]=useState<{own:Outcome[];sources:Ref[]}|null>(null);
 const [editing,setEditing]=useState<Outcome|null>(null),[title,setTitle]=useState(''),[summary,setSummary]=useState('');
 const [audience,setAudience]=useState<Outcome['audience']>('community'),[selected,setSelected]=useState<Ref[]>([]),[consent,setConsent]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [readError,setReadError]=useState(''),[editorError,setEditorError]=useState('');
 const [publishedLoading,setPublishedLoading]=useState(false),[editorLoading,setEditorLoading]=useState(false);
 const editorReady=editor!==null;
 const loading=publishedLoading||editorLoading;
 const mounted=useRef(false),publishedTicket=useRef(0),editorTicket=useRef(0),editorVisited=useRef(false);
 const session=client.sessionGeneration;
 const scope=useRef({client,eventId,session});scope.current={client,eventId,session};
 const inScope=useCallback(()=>mounted.current&&scope.current.client===client&&scope.current.eventId===eventId&&scope.current.session===session&&client.sessionGeneration===session,[client,eventId,session]);
 // The published response already enforces the event and source ACLs. Neither private
 // author history nor the eligible-reference picker is required to display it.
 const loadPublished=useCallback(async()=>{
  if(!inScope())return;
  const ticket=++publishedTicket.current,current=()=>inScope()&&ticket===publishedTicket.current;
  setPublishedLoading(true);
  try{
   const published=await client.get<{items:Outcome[]}>(`/event-highlights/${eventId}/outcomes`);
   if(!current())return;
   setItems(published.items);setReadError('');
  }catch(reason){if(current())setReadError(message(reason));}
  finally{if(current())setPublishedLoading(false);}
 },[client,eventId,inScope]);
 // History and reference choices still settle together; otherwise a selected reference
 // could be mislabeled unavailable simply because its choices have not arrived yet.
 const loadEditor=useCallback(async()=>{
  if(!inScope())return;
  const ticket=++editorTicket.current,current=()=>inScope()&&ticket===editorTicket.current;
  setEditor(null);setEditorLoading(true);
  try{
   const [history,available]=await Promise.all([
    client.get<{items:Outcome[]}>(`/event-highlights/${eventId}/outcomes/own`),
    client.get<{items:Ref[]}>(`/event-highlights/${eventId}/outcome-references`),
   ]);
   if(!current())return;
   setEditor({own:history.items,sources:available.items});setEditorError('');
  }catch(reason){if(current())setEditorError(message(reason));}
  finally{if(current())setEditorLoading(false);}
 },[client,eventId,inScope]);
 const load=useCallback(async()=>{
  await Promise.all([loadPublished(),editorVisited.current&&loadEditor()]);
 },[loadPublished,loadEditor]);
 useEffect(()=>{
  mounted.current=true;editorVisited.current=false;
  setItems([]);setEditor(null);setEditing(null);setReadError('');setEditorError('');setEditorLoading(false);onBindingChange(null);
  void loadPublished();
  return()=>{mounted.current=false;publishedTicket.current++;editorTicket.current++;onBindingChange(null);};
 },[loadPublished,onBindingChange]);
 function openEditor(open:boolean){
  if(!open||editorVisited.current||!inScope())return;
  editorVisited.current=true;void loadEditor();
 }
 // A confirmed write changes the bound media even if either subsequent editor read fails.
 function refreshAfterWrite(){
  return Promise.all([load(),onChanged()]);
 }
 const canAct=editorReady&&!busy;
 const canEdit=canAct&&editing?.state!=='published';
 function selectSource(ref:Ref,checked:boolean){
  if(!canEdit||!inScope())return;
  setConsent(false);
  setSelected(values=>checked?[...values,{kind:ref.kind,id:ref.id}]:values.filter(value=>key(value)!==key(ref)));
 }
 function edit(item:Outcome){
  if(!inScope())return;
  setEditing(item);setTitle(item.title);setSummary(item.summary);setAudience(item.audience);
  setSelected(item.refs.map(ref=>({kind:ref.kind,id:ref.id})));setConsent(false);setError('');
  onBindingChange(item.state==='withdrawn'?null:item.outcome_id);
 }
 const dirty=Boolean(editing&&(title!==editing.title||summary!==editing.summary||audience!==editing.audience||selected.map(key).join('|')!==editing.refs.map(key).join('|')));
 async function reloadEditing(){
  if(!canAct||!inScope()||!editing)return;setBusy(true);setError('');
  try{edit(await client.get<Outcome>(`/event-outcomes/${editing.outcome_id}`));}catch(reason){setError(message(reason));}finally{setBusy(false);}
 }
 async function save(event:React.FormEvent){
  event.preventDefault();if(!canEdit||!inScope())return;setBusy(true);setError('');setNotice('');
  try{
   const value=await client.post<Outcome>(editing?`/event-outcomes/${editing.outcome_id}/update`:`/event-highlights/${eventId}/outcomes`,{title,summary,audience,refs:selected.map(({kind,id})=>({kind,id}))},{idempotencyKey:crypto.randomUUID(),...(editing?{ifMatch:editing.aggregate_version}:{})});
   if(!inScope())return;
   edit(value);setNotice('摘要草稿已儲存。下方補上媒體時會綁定這份草稿，明確發布前只有你可閱讀。');
   await refreshAfterWrite();
  }catch(reason){setError(message(reason));}finally{setBusy(false);}
 }
 async function mutate(item:Outcome,action:'publish'|'withdraw'){
  if(!canAct||!inScope())return;
  setBusy(true);setError('');setNotice('');
  try{
   if(action==='publish'&&(!consent||dirty))throw new Error('請先儲存最新內容並確認發布權利與範圍。');
   const value=await client.post<Outcome>(`/event-outcomes/${item.outcome_id}/${action}`,action==='publish'?{consent_to_share:true}:{},{idempotencyKey:crypto.randomUUID(),ifMatch:item.aggregate_version});
   if(!inScope())return;
   if(editing?.outcome_id===item.outcome_id)edit(value);
   setConsent(false);setNotice(action==='publish'?'活動精華已依所選範圍發布。':'精華已撤下；綁定媒體與成果反向連結也停止顯示。');
   await refreshAfterWrite();
  }catch(reason){
   setError(message(reason));
   if(reason instanceof ApiError&&reason.status===412)setNotice('版本已變更。目前輸入保留；重新載入原紀錄會明確取代這些未儲存內容。');
  }finally{setBusy(false);}
 }
 return <section className="card stack outcome-section" aria-label="活動精華與成果">
  <h2>活動精華與成果</h2>
  <p className="field-hint">只整理自己有權分享的摘要與媒體。不可擷取私人對話、私有 Result；活動連結不代表出席、驗收或 XP。來源撤下或權限變更時，相關摘要、媒體與反向連結會停止顯示。</p>
  {readError&&<p role="alert">{readError}</p>}{editorError&&<p role="alert">{editorError}</p>}{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <button type="button" className="btn btn-secondary btn-small" disabled={busy||loading} aria-busy={loading} onClick={()=>void load()}>{loading?'正在載入精華與來源…':'重新載入精華與來源'}</button>
  {items.map(item=><article key={item.outcome_id} className="stack">
   <h3>{item.title}</h3><p>作者：{item.author.display_name}</p><p className="multiline-text">{item.summary}</p>
   {item.refs.length>0&&<ul>{item.refs.map(ref=><li key={key(ref)}>
    {ref.path&&ref.title?<a href={ref.path}>{ref.title}</a>:<span>來源目前不可閱讀</span>}
    {ref.author&&` · 作者：${ref.author.display_name}`}
   </li>)}</ul>}
  </article>)}
  <details onToggle={event=>openEditor(event.currentTarget.open)}><summary>整理自己的精華、媒體與成果來源</summary><div className="stack">
   {!editorReady&&<p className="field-hint">{editorError?'編輯資料未能載入；重新載入精華與來源後才可儲存。':'正在準備私人精華與可選成果…'}</p>}
   {editor?.own.map(item=><div className="actions" key={item.outcome_id}>
    <span>{item.title} · {item.state==='draft'?'私人草稿':item.state==='published'?'已發布':'已撤下'}</span>
    <button type="button" className="btn btn-secondary btn-small" disabled={!canAct} onClick={()=>{if(canAct)edit(item);}}>選取這份精華</button>
    {item.state==='published'&&<button type="button" className="btn btn-secondary btn-small" disabled={!canAct} onClick={()=>void mutate(item,'withdraw')}>撤下這份精華</button>}
   </div>)}
   <form className="stack" onSubmit={save}>
    <h3>{editing?'編輯自己的精華':'建立自己的精華'}</h3>
    <label className="field">精華標題<input required maxLength={120} value={title} disabled={busy||editing?.state==='published'} onChange={event=>{setTitle(event.target.value);setConsent(false);}}/></label>
    <label className="field">活動摘要<textarea required maxLength={4000} rows={4} value={summary} disabled={busy||editing?.state==='published'} onChange={event=>{setSummary(event.target.value);setConsent(false);}}/></label>
    <label className="field">發布範圍<select value={audience} disabled={busy||editing?.state==='published'} onChange={event=>{setAudience(event.target.value as Outcome['audience']);setConsent(false);}}><option value="community">社群會員</option><option value="guild">主辦公會目前成員</option><option value="public">任何人（公開）</option></select></label>
    <fieldset disabled={!canEdit}><legend>相關成果（選填，最多 8 項）</legend>
     <p className="field-hint">作品只對社群會員開放，不能綁定到公開精華。小隊成果與技能書仍依原作者目前發布權限。</p>
     {editor?.sources.map(ref=><label className="choice" key={key(ref)}>
      <input type="checkbox" checked={selected.some(value=>key(value)===key(ref))} onChange={event=>selectSource(ref,event.target.checked)} disabled={selected.length>=8&&!selected.some(value=>key(value)===key(ref))}/>
      {names[ref.kind]} · {ref.title} {ref.author?` · ${ref.author.display_name}`:''}
     </label>)}
     {editor&&selected.filter(ref=>!editor.sources.some(value=>key(value)===key(ref))).map(ref=><label className="choice" key={key(ref)}><input type="checkbox" checked onChange={()=>selectSource(ref,false)}/>原來源目前不可閱讀；取消勾選以移除</label>)}
    </fieldset>
    <div className="actions">
     <button className="btn btn-secondary btn-small" disabled={!canEdit}>儲存私人草稿</button>
     <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={()=>{setEditing(null);setTitle('');setSummary('');setAudience('community');setSelected([]);setConsent(false);onBindingChange(null);}}>建立另一份</button>
     {editing&&<button type="button" className="btn btn-secondary btn-small" disabled={!canAct} onClick={()=>void reloadEditing()}>重新載入原紀錄（取代未儲存輸入）</button>}
    </div>
    {editing&&editing.state==='draft'&&<>
     <p>下方媒體上傳目前綁定最後儲存的精華：{editing.title}。成功項目保留；失敗不會抹除摘要。</p>
     <label className="choice"><input type="checkbox" checked={consent} disabled={!canAct||dirty} onChange={event=>setConsent(event.target.checked)}/>我有權向所選範圍發布摘要、連結與綁定媒體，已保留真實作者及來源，並取得涉及人物所需同意。</label>
     <button type="button" className="btn btn-secondary btn-small" disabled={!canAct||!consent||dirty} onClick={()=>void mutate(editing,'publish')}>發布已儲存精華與綁定媒體</button>
    </>}
    {editing?.state==='published'&&<p>已發布內容須先撤下才能修改；新增媒體仍需確認原發布授權。</p>}
    {!editing&&<p className="field-hint">尚未選取精華。下方新增媒體會沿用原活動集錦的閱讀範圍；要保持私人草稿，請先儲存並選取精華。</p>}
   </form>
  </div></details>
 </section>;
}
