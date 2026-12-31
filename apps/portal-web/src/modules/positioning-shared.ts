import type {GuildSummary} from './Onboarding';

export function failure(error:unknown){return error instanceof Error?error.message:'暫時無法取得資料，請重試。';}

export function guildMasterLabel(guild?:GuildSummary){return guild?.guild_master?.display_name??(guild?.guild_master_nominee?.state==='pending'?`${guild.guild_master_nominee.display_name}（待連結會員帳號）`:'待任命');}
