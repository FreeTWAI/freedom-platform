import type { GuildTool } from '../guild-tools/catalog';
import type { ReactNode } from 'react';
import type { PortalClient } from '../api';
import type { SessionPayload, TabId } from '../types';
import type { SiteConfig } from '../modules/Community';
import type { MemberCardData } from '../modules/Membership';
import type { BellAction } from '../modules/NotificationBell';

export type FinderTool = Pick<GuildTool, 'guild_key' | 'tool_id' | 'title'>;

/** The shell supplies current state and existing actions; entries own no session or permission checks. */
export type PortalFeatureContext = {
  client: PortalClient;
  session: SessionPayload;
  site: SiteConfig | null;
  locationHash: string;
  /** Advances on accepted navigation, including a repeated selection of the same URL. */
  selection?: number;
  onTools?: (guild: string, tools: FinderTool[]) => void;
  canManageGuild?: boolean;
  canManagePlatform?: boolean;
  selectTab: (tab: TabId, hash?: string) => void;
  openHomeJournal: () => boolean;
  friendScope: 'accepted' | 'incoming';
  notificationTarget: (BellAction & { sequence: number }) | null;
  headerMember: MemberCardData | null;
  registerPageLeave: (guard: ((nextHash: string | null) => boolean) | null) => void;
  replaceBuyerLocation: (hash: string) => void;
  onSessionExpired: () => void;
  openMemberMessage: (memberId: string) => void;
  showIncomingFriends: () => void;
};

/** moduleId links to the existing development descriptor; it never grants runtime access. */
export type PortalFeatureEntry = {
  moduleId: string;
  placement: 'page' | 'overlay';
  render: (context: PortalFeatureContext) => ReactNode;
};

export type PortalFeatureEntries = Partial<Record<TabId, PortalFeatureEntry>>;
