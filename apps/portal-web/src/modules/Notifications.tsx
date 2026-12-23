import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {PortalClient} from '../api';
import {formatIsoLocal} from '../format';
import type {TabId} from '../types';
import {announceInboxChange,INBOX_ALL_READ,NOTIFICATIONS_READ,type InboxUnread} from './member-inbox';
import {isOrderNotificationAction,type OrderNotificationAction} from '../../../../modules/member-communications/types';
import {fail,merge,unconfirmed,uuid} from './communication-list-utils';
import './MemberSettings.css';

type ActionTab='members'|'squads'|'guilds'|'guild-workspace'|'messages'|'events'|'social'|'stores'|'reservations';
type NotificationAction={tab:Exclude<ActionTab,'stores'|'reservations'>;resource_id:string|null}|OrderNotificationAction;
type Notice={notification_id:string;kind:string;title:string;body:string;created_at:string;read_at:string|null;action:NotificationAction|null};
type NoticePage={items:Notice[];unread_count:number;next_offset:number|null};
const PAGE=20;
// Actions map to fixed in-app pages only; a notification can never supply a link.
const actionLabels:Record<ActionTab,string>={members:'前往工坊夥伴',squads:'前往小隊集合',guilds:'前往職業公會','guild-workspace':'前往公會管理',messages:'開啟私訊',events:'前往活動',social:'查看貼文',stores:'查看店家訂單',reservations:'查看我的訂單'};
const usableAction=(action:NotificationAction|null)=>{
  if(action?.tab==='stores'||action?.tab==='reservations')return isOrderNotificationAction(action)?action:null;
  return !action||!Object.hasOwn(actionLabels,action.tab)||(action.tab==='messages'||action.tab==='social')&&!uuid.test(action.resource_id??'')?null:action;
};

export function Notifications({client,onUnread,onNavigate,onSocial,onOrder,onOpenPeer}:{client:PortalClient;onUnread:()=>((count:InboxUnread,items?:ReadonlyArray<{notification_id:string;read_at:string|null}>)=>void);onNavigate:(id:TabId)=>void;onSocial?:(action:{tab:'social';resource_id:string})=>void;onOrder?:(action:OrderNotificationAction)=>void;onOpenPeer:(id:string)=>void}){
  const [items,setItems]=useState<Notice[]>([]),[nextOffset,setNextOffset]=useState<number|null>(null);
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading'),[error,setError]=useState('');
  const [more,setMore]=useState<{loading:boolean;error:string}>({loading:false,error:''});
  const [busy,setBusy]=useState<Record<string,boolean>>({}),[itemErrors,setItemErrors]=useState<Record<string,{message:string;navigate:boolean}>>({});
  // A manual refresh keeps the loaded list (and the focused button) on screen until the new page arrives.
  const [refresh,setRefresh]=useState({loading:false,error:''});
  // inFlight is the quietness of the full read that is still out, or null.
  const sessionGeneration=client.sessionGeneration;
  const scope=useRef({client,session:sessionGeneration});scope.current={client,session:sessionGeneration};
  const readProofs=useRef(new Map<string,string>()),readRequests=useRef(0),readIntents=useRef(new Map<string,{key:string;after:number}>());
  const unknownReads=useRef(new Set<string>()),readLocks=useRef(new Set<string>()),unreadGeneration=useRef(0),lifetime=useRef(0);
  const generation=useRef(0),inFlight=useRef<boolean|null>(null),keys=useRef(new Map<string,string>()),alive=useRef(true);
  // Late responses after leaving the page must not navigate or overwrite anything.
  useLayoutEffect(()=>{alive.current=true;keys.current.clear();unknownReads.current.clear();readIntents.current.clear();readProofs.current.clear();readLocks.current=new Set();setBusy({});setItemErrors({});setItems([]);setStatus('loading');return()=>{alive.current=false;lifetime.current++;generation.current++;unreadGeneration.current++;};},[client,sessionGeneration]);
  const load=useCallback(async(quiet=false)=>{
    // Older page responses cannot undo proof; a new full read starts after all retained proof.
    readProofs.current.clear();
    const current=++generation.current,countRequest=++unreadGeneration.current,readRequest=++readRequests.current,reportUnread=onUnread(),session=client.sessionGeneration,epoch=lifetime.current;
    const valid=()=>alive.current&&epoch===lifetime.current&&scope.current.client===client&&scope.current.session===session&&session===client.sessionGeneration&&current===generation.current;
    inFlight.current=quiet;setMore({loading:false,error:''});
    if(quiet)setRefresh({loading:true,error:''});else{setStatus('loading');setError('');setRefresh({loading:false,error:''});}
    try{
      const page=await client.get<NoticePage>(`/me/notifications?limit=${PAGE}&offset=0`);
      if(!valid())return;
      inFlight.current=null;setItems(keepReadProofs(page.items));setNextOffset(page.next_offset);if(countRequest===unreadGeneration.current){reconcileReads(page.items,readRequest);reportUnread(page.unread_count,page.items);}setStatus('ready');setRefresh({loading:false,error:''});
    }catch(cause){
      if(!valid())return;
      inFlight.current=null;
      if(countRequest===unreadGeneration.current)reportUnread(null);
      if(quiet){setRefresh({loading:false,error:fail(cause)});}else{setError(fail(cause));setStatus('error');}
    }
  },[client,onUnread,sessionGeneration]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{const update=()=>void load(true);window.addEventListener(INBOX_ALL_READ,update);window.addEventListener(NOTIFICATIONS_READ,update);return()=>{window.removeEventListener(INBOX_ALL_READ,update);window.removeEventListener(NOTIFICATIONS_READ,update)}},[load]);
  async function loadMore(){
    if(nextOffset===null||more.loading)return;
    const current=generation.current,countRequest=++unreadGeneration.current,readRequest=++readRequests.current,reportUnread=onUnread(),session=client.sessionGeneration,epoch=lifetime.current;
    const valid=()=>alive.current&&epoch===lifetime.current&&scope.current.client===client&&scope.current.session===session&&session===client.sessionGeneration&&current===generation.current;
    setMore({loading:true,error:''});
    try{
      const page=await client.get<NoticePage>(`/me/notifications?limit=${PAGE}&offset=${nextOffset}`);
      if(!valid())return;
      setItems(value=>merge(value,keepReadProofs(page.items),item=>item.notification_id));setNextOffset(page.next_offset);if(countRequest===unreadGeneration.current){reconcileReads(page.items,readRequest);reportUnread(page.unread_count,page.items);}setMore({loading:false,error:''});
    }catch(cause){if(valid()){setMore({loading:false,error:fail(cause)});if(countRequest===unreadGeneration.current)reportUnread(null);}}
  }
  async function refreshUnread(){
    const current=++unreadGeneration.current,readRequest=++readRequests.current,reportUnread=onUnread(),session=client.sessionGeneration,epoch=lifetime.current;
    const valid=()=>alive.current&&epoch===lifetime.current&&scope.current.client===client&&scope.current.session===session&&session===client.sessionGeneration&&current===unreadGeneration.current;
    // This read must not join a snapshot taken before the acknowledgement.
    try{const page=await client.get<NoticePage>('/me/notifications?limit=1&offset=0');if(valid()){reconcileReads(page.items,readRequest);reportUnread(page.unread_count,page.items);}}catch{if(valid())reportUnread(null);}
  }
  function keepReadProofs(records:Notice[]){
    return records.map(item=>readProofs.current.has(item.notification_id)?{...item,read_at:readProofs.current.get(item.notification_id)!}:item);
  }
  function reconcileReads(records:ReadonlyArray<{notification_id:string;read_at:string|null}>,request:number){
    if(!alive.current||scope.current.client!==client||scope.current.session!==client.sessionGeneration)return;
    const confirmed=new Map<string,string>();
    for(const record of records){
      const intent=readIntents.current.get(record.notification_id);
      if(!intent||request<=intent.after||typeof record.read_at!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(record.read_at)||!Number.isFinite(Date.parse(record.read_at)))continue;
      readIntents.current.delete(record.notification_id);keys.current.delete(record.notification_id);unknownReads.current.delete(record.notification_id);
      confirmed.set(record.notification_id,record.read_at);readProofs.current.set(record.notification_id,record.read_at);
    }
    if(!confirmed.size)return;
    // A count-only read can confirm an already loaded row without another write or navigation.
    setItems(current=>current.map(item=>confirmed.has(item.notification_id)?{...item,read_at:confirmed.get(item.notification_id)!}:item));
    setItemErrors(current=>{const next={...current};for(const id of confirmed.keys())delete next[id];return next;});
  }
  function go(action:NotificationAction){
    if(action.tab==='stores'||action.tab==='reservations'){if(isOrderNotificationAction(action))onOrder?.(action);return;}
    if(action.tab==='messages'){onOpenPeer(action.resource_id!);return;}
    if(action.tab==='social'&&onSocial){onSocial({tab:'social',resource_id:action.resource_id!});return;}
    onNavigate(action.tab);
  }
  async function markRead(item:Notice,then?:NotificationAction){
    const id=item.notification_id;if(readLocks.current.has(id)||!alive.current)return;
    const session=client.sessionGeneration,epoch=lifetime.current,locks=readLocks.current;
    const sameSession=()=>scope.current.client===client&&scope.current.session===session&&session===client.sessionGeneration;
    const valid=()=>alive.current&&epoch===lifetime.current&&sameSession();
    locks.add(id);setBusy(value=>({...value,[id]:true}));setItemErrors(({[id]:_,...rest})=>rest);
    const key=keys.current.get(id)??crypto.randomUUID();keys.current.set(id,key);
    const previous=readIntents.current.get(id),intent=previous?.key===key?previous:{key,after:readRequests.current};readIntents.current.set(id,intent);
    try{
      const result=await client.post<{notification_id:string;read_at:string}>(`/me/notifications/${encodeURIComponent(id)}/read`,{},{idempotencyKey:key});
      // A same-session acknowledgement still refreshes the shell after this list closes.
      if(!sameSession())return;
      if(!result||typeof result.read_at!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(result.read_at)||!Number.isFinite(Date.parse(result.read_at))||result.notification_id!==undefined&&result.notification_id!==id)throw new Error();
      keys.current.delete(id);unknownReads.current.delete(id);readIntents.current.delete(id);announceInboxChange();
      if(!valid())return;
      setItems(value=>value.map(entry=>entry.notification_id===id?{...entry,read_at:result.read_at}:entry));
      // Invalidate both full-page and pagination snapshots taken before the write.
      generation.current++;setMore({loading:false,error:''});
      if(inFlight.current!==null)void load(inFlight.current);
      void refreshUnread();
      if(then)go(then);
    }catch(cause){
      if(!valid()||readIntents.current.get(id)!==intent)return;
      intent.after=readRequests.current;
      if(unconfirmed(cause))unknownReads.current.add(id);else if(!unknownReads.current.has(id))keys.current.delete(id);
      setItemErrors(value=>({...value,[id]:{message:`標為已讀未完成：${fail(cause,'請重試。')}`,navigate:Boolean(then)}}));
    }finally{locks.delete(id);if(valid())setBusy(({[id]:_,...rest})=>rest);}
  }
  if(status==='loading')return <p role="status">正在讀取通知…</p>;
  if(status==='error')return <div className="banner banner-error" role="alert">通知讀取失敗：{error}<div className="messages-actions"><button className="btn btn-ghost" type="button" onClick={()=>void load()}>重新讀取通知</button></div></div>;
  return <div className="stack">
    <div className="messages-actions"><button className="btn btn-ghost" type="button" aria-disabled={refresh.loading} onClick={()=>{if(!refresh.loading)void load(true);}}>{refresh.loading?'正在整理通知…':'重新整理通知'}</button></div>
    {refresh.error&&<p className="banner banner-error" role="alert">通知重新整理失敗：{refresh.error}</p>}
    <h2 className="member-section-title">最新通知</h2>
    {items.length===0?<p className="empty">目前沒有通知。</p>:<ul className="messages-list" aria-label="通知">
      {items.map(item=>{
        const id=item.notification_id,action=usableAction(item.action),problem=itemErrors[id];
        const orderAction=action?.tab==='stores'||action?.tab==='reservations';
        return <li key={id} className={item.read_at?undefined:'is-unread'} data-notification={id}>
          <h3>{item.title}</h3>
          <p className="messages-body">{item.body}</p>
          <p className="messages-meta">{formatIsoLocal(item.created_at)} · {item.read_at?'已讀':'未讀'}</p>
          <div className="messages-actions">
            {action&&(!orderAction||onOrder)&&<button className="btn btn-primary" type="button" disabled={busy[id]} onClick={()=>item.read_at?go(action):void markRead(item,action)}>{actionLabels[action.tab]}</button>}
            {!item.read_at&&<button className="btn btn-ghost" type="button" disabled={busy[id]} onClick={()=>void markRead(item)}>{busy[id]?'正在標記…':'標為已讀'}</button>}
          </div>
          {problem&&<div className="banner banner-error" role="alert">{problem.message}<div className="messages-actions">
            <button className="btn btn-ghost" type="button" disabled={busy[id]} onClick={()=>void markRead(item,problem.navigate&&action?action:undefined)}>重試標為已讀</button>
            {problem.navigate&&action&&<button className="btn btn-ghost" type="button" onClick={()=>go(action)}>不標已讀，直接{actionLabels[action.tab]}</button>}
          </div></div>}
        </li>;
      })}
    </ul>}
    {more.error&&<div className="banner banner-error" role="alert">更多通知讀取失敗：{more.error}</div>}
    {nextOffset!==null&&<div className="messages-actions"><button className="btn btn-ghost" type="button" disabled={more.loading} onClick={()=>void loadMore()}>{more.loading?'正在讀取…':more.error?'重試載入更多通知':'載入更多通知'}</button></div>}
  </div>;
}
