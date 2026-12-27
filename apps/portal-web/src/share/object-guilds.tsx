import type { PortalClient } from '../api';
import { guildKeyFromHash, guildRoute } from '../modules/guild-launchpad-route';

export type ObjectGuild = { guild_key: string; name: string };
let directory: { client: PortalClient; generation: number; read: Promise<ObjectGuild[]> } | undefined;

export function objectGuilds(client: PortalClient) {
  const generation = client.sessionGeneration;
  if (directory?.client === client && directory.generation === generation) return directory.read;
  const read = client.get<{ items: ObjectGuild[] }>('/guilds/directory?projection=labels').then(result => {
    if (!Array.isArray(result?.items) || !result.items.every(item =>
      typeof item?.guild_key === 'string' && typeof item.name === 'string'
      && guildKeyFromHash(`#guilds/${item.guild_key}`) === item.guild_key)) throw new Error('暫時無法載入討論。');
    return result.items;
  });
  directory = { client, generation, read };
  void read.catch(() => { if (directory?.read === read) directory = undefined; });
  return read;
}

export function GuildChip({ guildKey, guilds }: { guildKey: string | null; guilds: ObjectGuild[] | null }) {
  // A key the directory does not name (directory unavailable, or a guild it no longer lists) stays plain text, never a link.
  const guild = guilds?.find(item => item.guild_key === guildKey);
  return guild ? <a className="pill" href={guildRoute(guild.guild_key)}>{guild.name}</a> : <span className="muted">{guildKey || '不分類'}</span>;
}
