import { RepositoryLibrary } from './Community';
import { useCallback,useEffect,useRef,useState,type FormEvent } from 'react';
import { requireItems } from '../api';
import { useModuleMutation,type ModulePanelProps } from './shared';
import { LoadError,SafeLink,type Project } from './OpenSourcePanelParts';

type Campaign={campaign_id:string;title:string;audience:string;goal:string;draft_text:string;aggregate_version:number;source_snapshot:{kind:string;title?:string;brief?:string;commit_sha?:string;license_spdx?:string;repository_url?:string;source_version?:string;currency?:string;net_price_minor?:string};shares:{share_id:string;channel:string;share_url:string;note:string;verification_status:string}[]};
type CampaignPage={items:Campaign[];next_offset:number|null};
type SupplierProduct={product_id:string;title:string;current_offer:{revision:number}};

const blankCampaign={title:'',audience:'',goal:'',draft_text:'',source_selection:'',source_brief:''};
export function MarketingPanel({client,session}:ModulePanelProps) {
  const [shelfVisited,setShelfVisited]=useState(false);
  const [campaigns,setCampaigns]=useState<Campaign[]>([]),[projects,setProjects]=useState<Project[]>([]),[draft,setDraft]=useState({...blankCampaign});
  const [products,setProducts]=useState<SupplierProduct[]>([]);
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
  const [campaignNextOffset,setCampaignNextOffset]=useState<number|null>(null),[campaignLoadingMore,setCampaignLoadingMore]=useState(false),[campaignPageError,setCampaignPageError]=useState<string|null>(null);
  // Creation shifts the offset, so it must not overlap a continuation request.
  const campaignOperationPending=useRef(false);
  const {mutate,busy,error}=useModuleMutation(client);
  const refresh=useCallback(async()=>{
    setLoading(true);setLoadError(null);setCampaignPageError(null);
    try{
      const [campaignData,projectData,productData]=await Promise.all([
        client.get<CampaignPage>('/marketing/campaigns?limit=20&offset=0'),
        client.get('/opensource/projects'),
        client.get('/supplier/products'),
      ]);
      setCampaigns(campaignData.items);setCampaignNextOffset(campaignData.next_offset);
      setProjects(requireItems<Project>(projectData,'開源作品').filter(p=>p.owner_ref===session.user.user_id));
      setProducts(requireItems<SupplierProduct>(productData,'供貨商品'));
    }catch(cause){setLoadError(cause instanceof Error?cause.message:'無法載入行銷工作室。');}finally{setLoading(false);}
  },[client,session.user.user_id]);
  useEffect(()=>{void refresh();},[refresh]);
  const saveCampaign=useCallback((saved:Campaign)=>{
    setCampaigns(current=>current.map(campaign=>campaign.campaign_id===saved.campaign_id?saved:campaign));
  },[]);
  const loadMoreCampaigns=useCallback(async()=>{
    if(loading||campaignNextOffset===null||campaignOperationPending.current)return;
    campaignOperationPending.current=true;
    setCampaignLoadingMore(true);setCampaignPageError(null);
    try{
      const page=await client.get<CampaignPage>(`/marketing/campaigns?limit=20&offset=${campaignNextOffset}`);
      setCampaigns(current=>{const seen=new Set(current.map(campaign=>campaign.campaign_id));return [...current,...page.items.filter(campaign=>!seen.has(campaign.campaign_id))];});
      setCampaignNextOffset(page.next_offset);
    }catch(cause){setCampaignPageError(cause instanceof Error?cause.message:'無法載入更多行銷草稿。');}finally{campaignOperationPending.current=false;setCampaignLoadingMore(false);}
  },[campaignNextOffset,client,loading]);
  async function create(event:FormEvent){
    event.preventDefault();
    if(loading||campaignOperationPending.current)return;
    campaignOperationPending.current=true;setNotice(null);
    try{
      const {source_selection,...content}=draft;const [kind,sourceId]=source_selection.split(':');
      const saved=await mutate<Campaign>('/marketing/campaigns',{...content,source_project_id:kind==='oss'?sourceId:null,source_supplier_product_id:kind==='supplier'?sourceId:null,source_brief:source_selection?'':draft.source_brief});
      if(saved){setDraft({...blankCampaign});setCampaigns(current=>[saved,...current.filter(campaign=>campaign.campaign_id!==saved.campaign_id)]);setCampaignNextOffset(current=>current===null?null:current+1);setNotice('私人草稿已儲存，可以繼續編輯或自行分享。');}
    }finally{campaignOperationPending.current=false;}
  }
  return <div className="stack">
    {notice&&<p className="banner banner-info" role="status">{notice}</p>}{error&&<p className="banner banner-error" role="alert">{error}</p>}<LoadError error={loadError} retry={()=>void refresh()}/>
    <div className="card-grid"><section className="card stack"><div className="section-head"><h2>建立行銷草稿</h2><p>先寫文案，再到你選擇的平台自行發布。</p></div>
      <form className="stack" onSubmit={create}>
        <label className="field">內容來源<select data-guide-anchor="marketing:source" value={draft.source_selection} onChange={e=>setDraft({...draft,source_selection:e.target.value})}><option value="">自行填寫活動簡述</option>{projects.length>0&&<optgroup label="我的開源作品">{projects.map(p=><option key={p.project_id} value={`oss:${p.project_id}`}>{p.title} · {p.current_version.commit_sha.slice(0,7)}</option>)}</optgroup>}{products.length>0&&<optgroup label="我的供貨商品">{products.map(p=><option key={p.product_id} value={`supplier:${p.product_id}`}>{p.title} · 供貨版本 {p.current_offer.revision}</option>)}</optgroup>}</select>{!loading&&!projects.length&&!products.length&&<span className="field-hint">登錄開源作品或供貨商品後，可直接引用固定版本作為來源。</span>}</label>
        {!draft.source_selection&&<label className="field">活動來源簡述<textarea required maxLength={3000} placeholder="真實提供什麼、適用條件與需要注意的限制。" value={draft.source_brief} onChange={e=>setDraft({...draft,source_brief:e.target.value})}/></label>}
        <label className="field">活動名稱<input required maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
        <label className="field">想分享給誰<input required maxLength={1000} value={draft.audience} onChange={e=>setDraft({...draft,audience:e.target.value})}/></label>
        <label className="field">希望對方下一步做什麼<input required maxLength={1000} value={draft.goal} onChange={e=>setDraft({...draft,goal:e.target.value})}/></label>
        <label className="field">文案草稿<textarea required rows={6} maxLength={6000} value={draft.draft_text} onChange={e=>setDraft({...draft,draft_text:e.target.value})}/></label>
        <button className="btn btn-primary" disabled={busy||campaignLoadingMore||loading}>儲存私人草稿</button>
      </form></section>
      <section className="stack" aria-label="我的行銷草稿" data-guide-anchor="marketing:drafts"><div className="section-head"><h2>我的行銷草稿</h2><p>已載入 {campaigns.length} 份 · 來源版本會保留下來，方便日後核對。</p></div>{loading&&<p role="status">正在載入草稿…</p>}{!loading&&!loadError&&campaigns.length===0&&<div className="card empty"><h3>把第一個想法寫下來</h3><p>從你的一件作品或活動開始，先準備一段能讓人理解的介紹。</p></div>}{campaigns.map(campaign=><CampaignCard key={campaign.campaign_id} campaign={campaign} client={client} onSaved={saveCampaign}/>)}{campaignPageError&&<p className="banner banner-error" role="alert">{campaignPageError}</p>}{campaignNextOffset!==null&&<div className="actions"><button type="button" className="btn btn-secondary btn-small" disabled={campaignLoadingMore||busy||loading} onClick={()=>void loadMoreCampaigns()}>{campaignLoadingMore?'載入中…':'載入更多行銷草稿'}</button></div>}</section>
    </div>
    <details className="card" onToggle={event=>{if(event.currentTarget.open)setShelfVisited(true);}}>
      <summary>行銷與影音公會的技能書</summary>
      {shelfVisited&&<RepositoryLibrary client={client} ids={['social-post','typo-studio','video-autopilot','short-drama','media-generator']} title="Hao 的行銷與影音技能書"/>}
    </details>
  </div>;
}

function CampaignCard({campaign,client,onSaved}:{campaign:Campaign;client:ModulePanelProps['client'];onSaved:(campaign:Campaign)=>void}) {
  const [editing,setEditing]=useState(false),[sharing,setSharing]=useState(false),[draft,setDraft]=useState({title:campaign.title,audience:campaign.audience,goal:campaign.goal,draft_text:campaign.draft_text});
  const [share,setShare]=useState({channel:'',share_url:'',note:''}),[notice,setNotice]=useState<string|null>(null);
  const {mutate,busy,error}=useModuleMutation(client);
  async function revise(event:FormEvent){event.preventDefault();const result=await mutate<Campaign>(`/marketing/campaigns/${campaign.campaign_id}:revise`,draft,campaign.aggregate_version);if(result){setEditing(false);setNotice('草稿已更新；既有分享紀錄保留當時的文案。');onSaved(result);}}
  async function saveShare(event:FormEvent){event.preventDefault();const result=await mutate<Campaign>(`/marketing/campaigns/${campaign.campaign_id}/shares`,share,campaign.aggregate_version);if(result){setSharing(false);setShare({channel:'',share_url:'',note:''});setNotice('分享連結已記錄，標示為你的人工回報。');onSaved(result);}}
  return <article className="card stack" aria-label={`行銷活動：${campaign.title}`}><div className="card-head"><h3>{campaign.title}</h3><span className="pill">私人草稿</span></div>
    <dl className="meta"><div><dt>分享對象</dt><dd>{campaign.audience}</dd></div><div><dt>下一步</dt><dd>{campaign.goal}</dd></div><div><dt>來源</dt><dd>{campaign.source_snapshot.kind==='oss_project'?`${campaign.source_snapshot.title} · ${campaign.source_snapshot.commit_sha?.slice(0,12)} · ${campaign.source_snapshot.license_spdx}`:campaign.source_snapshot.kind==='supplier_product'?`${campaign.source_snapshot.title} · 供貨版本 ${campaign.source_snapshot.source_version} · 供貨價 ${campaign.source_snapshot.currency} ${(Number(campaign.source_snapshot.net_price_minor)/100).toFixed(2)}（非零售價）`:<span className="draft-copy">{campaign.source_snapshot.brief}</span>}</dd></div></dl>
    <div className="help-box"><p className="draft-copy">{campaign.draft_text}</p></div>
    <div className="actions"><button className="btn btn-ghost" disabled={busy} onClick={()=>{setDraft({title:campaign.title,audience:campaign.audience,goal:campaign.goal,draft_text:campaign.draft_text});setEditing(!editing);}}>編輯草稿</button><button className="btn btn-ghost" disabled={busy} onClick={()=>setSharing(!sharing)}>記錄分享連結</button></div>
    {notice&&<p role="status" className="status-note">{notice}</p>}{error&&<p role="alert" className="banner banner-error">{error}</p>}
    {editing&&<form className="stack" onSubmit={revise}><label className="field">活動名稱<input required maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label className="field">想分享給誰<input required maxLength={1000} value={draft.audience} onChange={e=>setDraft({...draft,audience:e.target.value})}/></label><label className="field">希望對方下一步做什麼<input required maxLength={1000} value={draft.goal} onChange={e=>setDraft({...draft,goal:e.target.value})}/></label><label className="field">文案草稿<textarea required maxLength={6000} rows={6} value={draft.draft_text} onChange={e=>setDraft({...draft,draft_text:e.target.value})}/></label><button className="btn btn-primary" disabled={busy}>儲存草稿修改</button></form>}
    {sharing&&<form className="stack" onSubmit={saveShare}><p className="hint">發布後，把文章或推薦連結貼回來。這裡只記錄你的分享，不代表已驗證成效或收入。</p><label className="field">分享渠道<input required maxLength={80} placeholder="例如：Discord、LINE、部落格" value={share.channel} onChange={e=>setShare({...share,channel:e.target.value})}/></label><label className="field">分享／推薦連結<input required type="url" maxLength={2000} value={share.share_url} onChange={e=>setShare({...share,share_url:e.target.value})}/></label><label className="field">分享備註（選填）<textarea maxLength={1000} value={share.note} onChange={e=>setShare({...share,note:e.target.value})}/></label><button className="btn btn-primary" disabled={busy}>儲存分享紀錄</button></form>}
    {campaign.shares.length>0&&<section className="stack" aria-label="人工分享紀錄"><h4>人工分享紀錄</h4>{campaign.shares.map(record=><div key={record.share_id}><SafeLink href={record.share_url}>{record.channel}</SafeLink><p className="hint">自行回報，未驗證發布或成效{record.note?<> · <span className="multiline-text">{record.note}</span></>:''}</p></div>)}</section>}
  </article>;
}
