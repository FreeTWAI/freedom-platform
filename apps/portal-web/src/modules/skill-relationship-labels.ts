// Presentation labels for a member's self-declared relationship, not verified authority.
export type Relationship = 'author' | 'maintainer' | 'contributor' | 'curator';
export const relationshipLabels: Record<Relationship, string> = { author: '原作者', maintainer: '維護者', contributor: '貢獻者', curator: '推薦／整理者' };
