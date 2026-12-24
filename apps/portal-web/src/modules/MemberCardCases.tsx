import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiError,type PortalClient} from '../api';
type Case={case_id:string;requester_name:string;requester_email:string;message:string;state:'open'|'closed';notification_status:string;created_at:string};
type Receipt={case_id:string;status:'received';notification_status:string};
export function MemberCardCases({client,token,owner,name}:{client:PortalClient;token:string;owner:boolean;name:string}){
  const [offset,setOffset]=useState(0),[nextOffset,setNextOffset]=useState<number|null>(null);
  const [items,setItems]=useState<Case[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[receipt,setReceipt]=useState<Receipt|null>(null);
  const pending=useRef<{request_id:string;name:string;email:string;message:string;website:string}|null>(null),sending=useRef(false),live=useRef(true);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  async function load(){try{const data=await client.get<{items:Case[];next_offset:number|null}>(`/me/member-card-cases?offset=${offset}`);if(live.current){setItems(data.items);setNextOffset(data.next_offset);};}catch{if(live.current)setError('聯絡清單暫時無法讀取，請重試。');}}
  useEffect(()=>{if(owner)void load();},[owner,client,offset]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(sending.current)return;
    const data=new FormData(event.currentTarget);
    const command=pending.current??{request_id:crypto.randomUUID(),name:String(data.get('name')??''),email:String(data.get('email')??''),message:String(data.get('message')??''),website:String(data.get('website')??'')};
    pending.current=command;sending.current=true;setBusy(true);setError('');
    try{const result=await client.post<Receipt>(`/public/member-cards/${token}/cases`,command,{idempotencyKey:command.request_id,suppressConsole:true});
      if(!result||result.case_id!==command.request_id||result.status!=='received')throw new Error('invalid receipt');
      if(live.current){setReceipt(result);pending.current=null;}
    }catch(cause){if(live.current){if(cause instanceof ApiError&&cause.definitiveResponse&&!cause.network&&cause.status<500){pending.current=null;setError(cause.message);}else setError('尚未確認送出結果。請重試同一筆聯絡，不必重新填寫。');}}
    finally{sending.current=false;if(live.current)setBusy(false);}
  }
  async function close(id:string){if(sending.current)return;sending.current=true;setBusy(true);setError('');try{await client.post(`/me/member-card-cases/${id}/close`,{},{idempotencyKey:crypto.randomUUID()});await load();}catch{setError('結案未確認，請重新讀取後重試。');}finally{sending.current=false;if(live.current)setBusy(false);}}
  return <section id="help" className={owner?"stack":"card stack"} aria-labelledby="card-help-title"><h2 id="card-help-title">{owner?'名片收到的聯絡':`找 ${name} 幫忙`}</h2>
    {owner?<><p className="field-hint">僅本人可見。來信人提供的 Email 尚未驗證，回覆前請確認內容。</p><button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={()=>void load()}>重新讀取</button>{!items.length?<p>目前沒有聯絡紀錄。</p>:items.map(item=><article key={item.case_id} className="stack"><h3>{item.requester_name} · {item.state==='closed'?'已結案':'待回覆'}</h3><p>{item.message}</p><a href={`mailto:${item.requester_email}`}>Email 回覆：{item.requester_email}</a><p className="field-hint">通知：{item.notification_status==='sent'?'已寄出':item.notification_status==='pending'?'寄送中':'Email 通知未啟用'}</p>{item.state==='open'&&<button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={()=>void close(item.case_id)}>標為已結案</button>}</article>)}<div className="actions">{offset>0&&<button type="button" className="btn btn-ghost btn-small" onClick={()=>setOffset(Math.max(0,offset-50))}>上一頁</button>}{nextOffset!==null&&<button type="button" className="btn btn-ghost btn-small" onClick={()=>setOffset(nextOffset)}>下一頁</button>}</div></>:receipt?<div role="status"><p>聯絡已收下，案件編號：{receipt.case_id}</p><p>{receipt.notification_status==='unavailable'?'對方可登入名片查看；Email 通知尚未啟用。':'對方可登入名片查看，Email 通知將另行寄送。'}</p><p>是否協助及回覆時間由對方決定。</p></div>:<form className="stack" onSubmit={event=>void submit(event)}><p>留下想解決的問題與回覆信箱。資料只提供給這張名片的本人。</p><fieldset disabled={busy||pending.current!==null} className="stack"><label className="field">稱呼<input name="name" required maxLength={80} autoComplete="name"/></label><label className="field">Email<input name="email" type="email" required maxLength={200} autoComplete="email"/></label><label className="field">想請教的問題<textarea name="message" required minLength={10} maxLength={3000} rows={5}/></label><label hidden>Website<input name="website" tabIndex={-1} autoComplete="off"/></label></fieldset><button className="btn btn-primary" disabled={busy}>{busy?'送出中…':pending.current?'重試原聯絡':'送出聯絡'}</button><p className="field-hint">每個網路來源每小時最多 3 次。請勿填寫密碼或其他秘密。</p></form>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
