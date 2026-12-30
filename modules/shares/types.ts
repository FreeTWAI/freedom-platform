import type { RepositorySnapshot } from '../github-social/provider.js';
import type { PoolClient } from 'pg';
import type { Actor } from '../identity-membership/service.js';
import type { PreviewFetch } from '../community/link-preview.js';
export const SHARE_KINDS=['repository','link','event','work','post','service'] as const;
export const SHARE_LINK_TYPES=['event','game','product'] as const;
export const SHARE_OBJECT_TYPES=[...new Set([...SHARE_KINDS,...SHARE_LINK_TYPES])] as const;
export type ShareLinkType=typeof SHARE_LINK_TYPES[number];
export type ShareObjectType=typeof SHARE_OBJECT_TYPES[number];
export type ShareKind=typeof SHARE_KINDS[number];
export type ShareInput = {kind?:ShareKind;link_type?:ShareLinkType;url?:string;ref_id?:string;text?:string;guild_key?:string};
export type ShareRow = {share_id:string;community_id:string;kind:ShareKind;link_type:ShareLinkType|null;canonical_key:string;canonical_url:string;repo_id:string|null;ref_table:string|null;ref_id:string|null;title:string;first_sharer_user_id:string|null;state:'published'|'hidden'|'retracted';guild_key:string|null;legacy_ref?:unknown;reports_confirmed_at?:Date|null;editor_notes:Record<string,unknown>;created_at:Date};
export type RepositoryFacts = {metrics?:RepositorySnapshot;id:string;full_name:string;url:string;description:string;archived:boolean;fork:boolean;owner_id:string;owner_login:string;default_branch:string;stars:number;topics:string[];homepage:string|null;license_spdx:string|null;head_sha?:string|null};
export type PreparedShare = {event?:import('./adapters/event-import.js').ImportedEvent;kind:ShareKind;canonical_key:string;canonical_url:string;title:string;ref_table?:string;ref_id?:string;repository?:RepositoryFacts};
export type AdapterContext = {signal?:AbortSignal;fetcher?:typeof fetch;previewFetch?:PreviewFetch;token?:string;publicCommunity?:string|null;communityDiscoveryEnabled?:boolean;origin?:string};
/** prepare may perform bounded public network I/O; register/visible run on the caller's DB transaction. */
export interface ShareAdapter {
  kind:ShareKind;
  prepare(input:ShareInput,context:AdapterContext):Promise<PreparedShare>;
  authorize?(q:PoolClient,actor:Actor,prepared:PreparedShare):Promise<void>;
}
