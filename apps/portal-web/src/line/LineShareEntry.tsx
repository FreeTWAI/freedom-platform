import {useEffect} from 'react';
import {openShareComposer} from '../share/share-port';
/** Mounted only for the enabled LINE share deep link after the ordinary launcher. */
export default function LineShareEntry(){
 useEffect(()=>{let active=true;const frame=requestAnimationFrame(()=>{if(active)void openShareComposer();});return()=>{active=false;cancelAnimationFrame(frame);};},[]);
 return null;
}
