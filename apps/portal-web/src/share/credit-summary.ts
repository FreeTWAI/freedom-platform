import type {CreditFact} from '../../../../modules/shares/credit';
import type {PortalClient} from '../api';

export type CreditTotal = Pick<CreditFact,'basis'|'role'> & {count:number};

export async function readCreditSummary(client:PortalClient,signal:AbortSignal){
  const {credits}=await client.get<{credits:CreditTotal[]}>('/me/credit?view=summary',{signal});
  return credits;
}

const categories: [CreditTotal['basis'],CreditTotal['role'],string][]=[
  ['created','sharer','首次分享'],
  ['shared_again','co_sharer','再分享'],
  ['claim_verified','original_author','原作者認領'],
  ['claim_verified','organizer','主辦人認領'],
  ['qualified_click_day','spreader','有效點閱天數（每項分享分開計）'],
  ['star_confirmed','sharer','確認加星（分享者）'],
  ['star_confirmed','spreader','確認加星（推廣者）'],
  ['registration','sharer','帶來報名（分享者）'],
  ['registration','spreader','帶來報名（推廣者）'],
];

export function creditLines(rows:readonly CreditTotal[]){
  return categories.map(([basis,role,label])=>({
    label,count:rows.find(row=>row.basis===basis&&row.role===role)?.count??0,
  }));
}

export function homeCreditText(rows:readonly CreditTotal[]){
  const total=(basis:CreditTotal['basis'])=>rows.reduce((sum,row)=>row.basis===basis?sum+row.count:sum,0);
  return `我的貢獻：首次分享 ${total('created')} 次、再分享 ${total('shared_again')} 次、認領成功 ${total('claim_verified')} 次`;
}
