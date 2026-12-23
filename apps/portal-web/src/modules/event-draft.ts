import {hoursFromNowLocalInput,localInputToIso} from '../format';
import {eventPrizeDrafts,eventPrizePayload,type EventPrizeDraft} from './event-prize-draft';
import type {EventPrizeDetail} from '../../../../modules/community/event-prize-details';
import type {EventPrizePhoto} from './event-prize-photo-client';

// Shared draft shapes and conversions; no React or event management imports.
export type CommunityEvent = {
  event_id:string; source_cover_url?:string|null; prize_details?:EventPrizeDetail[]; prize_photos?:EventPrizePhoto[]; help_need?:string|null; organizer_ref:string; organizer_name:string; title:string; description:string;
  starts_at:string; ends_at:string; mode:'online'|'in_person'|'hybrid'; location:string;
  event_kind:'reading_group'|'meetup'|'guild_skill_exchange'|'other';topic:string|null;online_url:string|null;visibility:'workshop'|'guild'|'referral'|'open';banner_url:string|null;banner_orientation:'landscape'|'portrait'|null;video_url:string|null;video_mime:'video/mp4'|'video/webm'|null;
  registration_policy?:'guest_allowed'|'community_member';
  capacity:number|null; state:'pending'|'published'|'rejected'|'cancelled'; aggregate_version:number;
  attending_count:number; my_rsvp:'going'|'cancelled'|null;guild_key:string|null;review_guild_key:string|null;can_review:boolean;review_reason:string|null;
};

export type Guild={guild_key:string;name:string;membership?:{state:string;member_tier?:'intern'|'full'}|null};
export type EventDraft = {source_cover_url?:string|null;prize_details?:EventPrizeDraft[];registration_policy:'guest_allowed'|'community_member';help_need?:string;title:string;description:string;starts_at:string;ends_at:string;mode:CommunityEvent['mode'];event_kind:CommunityEvent['event_kind'];topic:string;location:string;online_url:string;capacity:string;guild_key:string;visibility:CommunityEvent['visibility']};
export type EventPayload=Omit<EventDraft,'prize_details'|'help_need'|'topic'|'online_url'|'capacity'|'guild_key'>&{prize_details?:EventPrizeDetail[];help_need?:string|null;topic:string|null;online_url:string|null;capacity:number|null;guild_key:string|null};
export const blankEvent=():EventDraft=>({prize_details:[],registration_policy:'guest_allowed',title:'',description:'',starts_at:hoursFromNowLocalInput(24),ends_at:hoursFromNowLocalInput(25),mode:'in_person',event_kind:'other',topic:'',location:'',online_url:'',capacity:'',guild_key:'',visibility:'open'});
export function localTime(iso:string) {
  const date=new Date(iso), local=new Date(date.getTime()-date.getTimezoneOffset()*60_000);
  return local.toISOString().slice(0,16);
}
export const fromEvent=(item:CommunityEvent):EventDraft=>({source_cover_url:item.source_cover_url,prize_details:eventPrizeDrafts((item.prize_details===undefined?[]:item.prize_details)),registration_policy:item.registration_policy??'guest_allowed',help_need:item.help_need??'',title:item.title,description:item.description,starts_at:localTime(item.starts_at),ends_at:localTime(item.ends_at),mode:item.mode,event_kind:item.event_kind??'other',topic:item.topic??'',location:item.location,online_url:item.online_url??'',capacity:item.capacity===null?'':String(item.capacity),guild_key:item.guild_key??'',visibility:item.visibility??'workshop'});
export const eventPayload=(value:EventDraft):EventPayload=>({...value,description:value.description.trim()||value.title,prize_details:value.prize_details===undefined?undefined:eventPrizePayload(value.prize_details),...(value.help_need!==undefined?{help_need:value.help_need.trim()||null}:{}),starts_at:localInputToIso(value.starts_at),ends_at:localInputToIso(value.ends_at),topic:value.topic.trim()||null,online_url:value.online_url.trim()||null,capacity:value.capacity===''?null:Number(value.capacity),guild_key:value.guild_key||null});
