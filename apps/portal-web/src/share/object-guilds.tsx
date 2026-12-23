import { guildRoute } from '../modules/guild-launchpad-route';

export type ObjectGuild = { guild_key: string; name: string };
export function GuildChip({ guildKey, guilds }: { guildKey: string | null; guilds: ObjectGuild[] }) {
  const guild = guilds.find(item => item.guild_key === guildKey);
  return guild ? <a className="pill" href={guildRoute(guild.guild_key)}>{guild.name}</a> : <span className="muted">{guildKey ? '公會分類載入中…' : '不分類'}</span>;
}
