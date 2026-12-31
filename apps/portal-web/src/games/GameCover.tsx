import {useState} from 'react';
import {GAMES} from './domain';
import {PARTY_GAMES} from './party/catalog';
import {recipeOf} from './cooking/catalog';

/** UX-15: an illustration is a cover, never an earned result or a native screenshot. */
export function coverOf(id:string){
 const name=recipeOf(id)?.name??GAMES.find(g=>g.id===id)?.title??PARTY_GAMES.find(g=>g.id===id)?.title;
 return name?{id,name,src:`/games/absurd-daily/illustrated/${id}.webp`}:null;
}
// A card's action can be beside its artwork, or wrap it in the recipe grid.
function lobbySource(src:string){
 if(typeof IntersectionObserver==='undefined')return {src};
 return {ref(image:HTMLImageElement|null){
  if(!image||image.hasAttribute('src'))return;
  const card=image.closest('article,section');
  const observer=new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting))load();
  },{rootMargin:'600px 0px'});
  function stop(){observer.disconnect();card?.removeEventListener('focusin',load);}
  const load=()=>{stop();image.src=src;};
  card?.addEventListener('focusin',load);
  observer.observe(image);
  return stop;
 }};
}

export function GameCover({id,eager=false,className=''}:{id:string;eager?:boolean;className?:string}){
 const art=coverOf(id);
 return art?<Cover key={id} art={art} eager={eager} className={className}/>:null;
}

function Cover({art,eager,className}:{art:NonNullable<ReturnType<typeof coverOf>>;eager:boolean;className:string}){
 const [state,setState]=useState<'waiting'|'loaded'|'missing'>(eager?'loaded':'waiting');
 return <span className={`sg-cover ${className}`} data-cover-id={art.id}>
  {state==='missing'?<span className="sg-cover-fallback"><strong>{art.name}</strong><span>封面暫時未載入，仍可開始遊戲。</span></span>:<>
   {state==='waiting'&&<strong aria-hidden="true" style={{position:'absolute',inset:0,display:'grid',placeItems:'center'}}>{art.name}</strong>}
   <img {...(eager?{src:art.src}:lobbySource(art.src))} alt={`${art.name}的原創插畫封面`} width="512" height="340" loading="eager" decoding="async"
    style={state==='waiting'?{opacity:0}:undefined} onLoad={()=>setState('loaded')} onError={()=>setState('missing')}/>
  </>}
 </span>;
}
