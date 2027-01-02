export type CommunityPlatform = 'LINE' | 'Discord' | 'Facebook';
export type CommunityGroup = {readonly id: string; readonly platform: CommunityPlatform; readonly name: string; readonly status: 'active'; readonly url: string; readonly source: string};

export const workshopSite = {label: '自由工坊', url: 'https://freetwai.com'};
const lineInvite = (code: string) =>
  `https://line.me/ti/g2/${code}?utm_source=invitation&utm_medium=link_copy&utm_campaign=default`;

// The public catalog also exposes these four invitations under its original IDs.
export const catalogInvites = {
  // Public workshop invite with no scheduled expiry. Verify the channel and expiry before rotating.
  discord: 'https://discord.gg/MtccYqJxCx',
  line_claude: lineInvite('DPTQR_XE6IYP8c5lBxsbRwsvEUsxI-70p1jWoA'),
  line_grok: lineInvite('83dpd53WEvKWbgDROTV2t0z5hXnNSZTUTq17tg'),
  line_codex: lineInvite('qwiG-IhXAyEBMzVNt6J-I1ryqj6dKhNoyCTr2A'),
};

function group(id: string, platform: CommunityPlatform, name: string, shortName: string, url: string) {
  return {id, platform, name, url, label: `${platform}・${shortName}`, status: 'active' as const, source: '自由工坊友站連結'};
}

export const COMMUNITY_GROUPS = [
  group('discord-freedom', 'Discord', '自由工坊 Discord 社群', '自由工坊', catalogInvites.discord),
  group('line-claude', 'LINE', 'Claude Code 台灣交流討論區', 'Claude Code', catalogInvites.line_claude),
  group('line-grok', 'LINE', 'xAI Grok 台灣交流討論區', 'Grok', catalogInvites.line_grok),
  group('line-codex', 'LINE', 'Codex 台灣交流討論區', 'Codex', catalogInvites.line_codex),
  group('line-gemini', 'LINE', 'Gemini台灣交流討論區', 'Gemini', lineInvite('bcEl31n1-AnAeM3fo-ZKkdkyErG2GSObkzuSJQ')),
  group('line-meta-muse', 'LINE', 'Meta Muse AI 台灣交流討論區', 'Meta Muse AI', lineInvite('1KmHYEtPvF_dewJioFak4v6uQTaEMqHnYRyF8Q')),
  group('facebook-claude', 'Facebook', '台灣 Claude Taiwan', '台灣 Claude', 'https://www.facebook.com/groups/1317626560441303'),
  group('facebook-coding', 'Facebook', 'AI Coding 自由工坊｜CodeX・OpenClaw・Claude Code 實戰社群', 'AI Coding 自由工坊', 'https://www.facebook.com/groups/1356996282046050'),
  group('facebook-aidao', 'Facebook', '【自由工坊】AI 實戰研究所｜GPT・Gemini・Claude・AI應用', 'AI 實戰研究所', 'https://www.facebook.com/groups/aidao'),
  group('facebook-grok', 'Facebook', '台灣 Grok Taiwan', '台灣 Grok', 'https://www.facebook.com/groups/1004632619386221'),
] as const satisfies readonly CommunityGroup[];

export const communityLinks = [workshopSite, ...COMMUNITY_GROUPS.map(({label, url}) => ({label, url}))];
