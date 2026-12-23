import type {EventPrizeDetail} from '../../../../modules/community/event-prize-details';

export type EventPrizeDraft=Omit<EventPrizeDetail,'quantity'>&{quantity:string};
export const eventPrizeDrafts=(items:readonly EventPrizeDetail[]):EventPrizeDraft[]=>items.map(item=>({...item,quantity:String(item.quantity)}));
export const eventPrizePayload=(items:readonly EventPrizeDraft[]):EventPrizeDetail[]=>items.map(item=>({...item,
  name:item.name.trim(),description:item.description.trim(),quantity:Number(item.quantity),completion_rule:item.completion_rule.trim(),claim_note:item.claim_note.trim()}));
