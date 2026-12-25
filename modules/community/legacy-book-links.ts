// Old FreeTWAI forks are recognized only on input. Never use these aliases as
// destinations, repository ownership, or proof of maintainer permissions.
const legacyPaths:Readonly<Record<string,string>>={
  'social-post':'FreeTWAI/claude-skill-social-post',
  'typo-studio':'FreeTWAI/typo-studio',
  'video-autopilot':'FreeTWAI/video-autopilot-kit',
  'short-drama':'FreeTWAI/ai-short-drama',
  'hao-studio':'FreeTWAI/Hao0321-Studio-WEB',
  'media-generator':'FreeTWAI/ai-media-generator',
  'pos-pro':'FreeTWAI/pos-pro',
  'security-scanner':'FreeTWAI/ai-security-scanner',
  'ai-sister':'FreeTWAI/AI-Sister',
  'multi-ai-desktop':'FreeTWAI/multi-ai-chat-desktop',
  'multi-ai-chat':'FreeTWAI/multi-ai-chat',
};

export function legacyBookPath(id:string):string|null {
  return Object.hasOwn(legacyPaths,id)?legacyPaths[id]!:null;
}
