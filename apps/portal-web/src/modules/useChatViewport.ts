import {useEffect,useState} from 'react';

/** The console is always a single pane; the full inbox uses one pane on phones. */
export function useChatViewport(){
  const [mobile,setMobile]=useState(()=>window.matchMedia('(max-width:760px)').matches);
  useEffect(()=>{
    const media=window.matchMedia('(max-width:760px)'),update=()=>setMobile(media.matches);
    update();media.addEventListener('change',update);
    return()=>media.removeEventListener('change',update);
  },[]);
  return mobile;
}
