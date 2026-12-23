import {lineLiffUrl} from './constants.js';
/** PORTAL_PLACES labels; share opens the native composer from the LIFF entry. */
export function lineRichMenu(liffId:string){
 const places=[['home','動態'],['explore','探索'],['guilds','公會'],['automation','自動化'],['me','我的'],['share','分享']];
 const edges=[0,833,1666,2500];
 return {size:{width:2500,height:1686},selected:true,name:'自由工坊入口',chatBarText:'開啟自由工坊',areas:places.map(([place,label],i)=>({bounds:{x:edges[i%3],y:Math.floor(i/3)*843,width:edges[i%3+1]-edges[i%3],height:843},action:{type:'uri' as const,label,uri:lineLiffUrl(liffId,place)}}))};
}
