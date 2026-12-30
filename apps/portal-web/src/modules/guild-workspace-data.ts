export type Announcement={announcement_id:string;guild_key:string;title:string;body:string;state:'draft'|'published'|'archived';aggregate_version:number;created_at:string;updated_at:string};
export const failure=(error:unknown)=>error instanceof Error?error.message:'暫時無法完成，請重試。';
export const date=(value:string)=>new Date(value).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
