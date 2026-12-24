import type { FormEvent } from 'react';
import { useModuleMutation, type ModulePanelProps } from './shared';
import './ModuleDiscovery.css';

export type Store={store_id:string;name:string;description:string;support_contact:string};

export function LegacyStoreForm({client,onCreated}:{client:ModulePanelProps['client'];onCreated:(store:Store)=>void|Promise<void>}) {
  const {mutate,busy,error}=useModuleMutation(client);
  async function createStore(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget,d=new FormData(form);const result=await mutate<Store>('/retail/stores',{name:d.get('name'),description:d.get('description'),support_contact:d.get('support_contact')});if(result){form.reset();await onCreated(result);}}
  return <>{error&&<p role="alert" className="banner banner-error">{error}</p>}<form className="stack" aria-label="建立自己的商店" onSubmit={event=>void createStore(event)}><h3>建立自己的商店</h3><label className="field"><span>商店名稱</span><input name="name" required maxLength={120} placeholder="例如：山間選物"/></label><label className="field"><span>商店介紹</span><textarea name="description" required maxLength={1500}/></label><label className="field"><span>客服聯絡方式</span><input name="support_contact" required maxLength={250} placeholder="提供給合作方的聯絡方式"/></label><button className="btn btn-primary" disabled={busy}>建立預覽商店</button></form></>;
}
