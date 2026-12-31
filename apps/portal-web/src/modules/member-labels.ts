import type {PortalClient} from '../api';
import type {RecentEventsRead} from '../share/RecentEvents';
import type {MemberCardData} from './Membership';
import type {OnboardingView} from './Onboarding';

export type SkillGroup={id:string;label:string;options:{id:string;label:string}[]};
export async function loadDirectoryDefinition(client: PortalClient) {
  const definition = await client.get<{capability_categories: SkillGroup[]; equipment_categories: SkillGroup[]}>(
    '/assessment-definition?projection=labels',
  );
  const categories = [...definition.capability_categories, ...definition.equipment_categories];
  return {
    skills: definition.capability_categories,
    labels: Object.fromEntries(categories.flatMap(category => category.options).map(option => [option.id, option.label])),
  };
}
export async function loadLabels(client:PortalClient){return (await loadDirectoryDefinition(client)).labels;}

// Home, recommendations and settings share one definition per login, including in-flight reads.
const homeLabels = new WeakMap<PortalClient, {generation: number; read: ReturnType<typeof loadLabels>}>();
export function loadHomeLabels(client: PortalClient) {
  const generation = client.sessionGeneration;
  const cached = homeLabels.get(client);
  if (cached?.generation === generation) return cached.read;
  const read = loadLabels(client);
  homeLabels.set(client, {generation, read});
  void read.catch(() => {
    if (homeLabels.get(client)?.read === read) homeLabels.delete(client);
  });
  return read;
}

export type HomeOnboarding = {entry_mode?: string; assessment_completed?: boolean; skill_books?: unknown[]};
// Only the first page may consume the gate read and its matching header card.
type MemberEntry = {
  generation: number;
  userId: string;
  card?: Promise<MemberCardData>;
} & (
  | {tab: 'home'; onboarding: HomeOnboarding; events?: RecentEventsRead}
  | {tab: 'positioning'; onboarding: OnboardingView}
);
const entries = new WeakMap<PortalClient, MemberEntry>();

export function offerHomeEntry(client: PortalClient, userId: string, onboarding: HomeOnboarding, events?: RecentEventsRead) {
  entries.set(client, {generation: client.sessionGeneration, userId, tab: 'home', onboarding, events});
}

export function offerPositioningEntry(client: PortalClient, userId: string, onboarding: OnboardingView) {
  entries.set(client, {generation: client.sessionGeneration, userId, tab: 'positioning', onboarding});
}

export function dropMemberEntry(client: PortalClient) {
  entries.delete(client);
}

function currentEntry(client: PortalClient, userId: string) {
  const entry = entries.get(client);
  if (entry?.generation === client.sessionGeneration && entry.userId === userId) return entry;
}

export function peekHomeEntry(client: PortalClient, userId: string) {
  const entry = currentEntry(client, userId);
  if (entry?.tab === 'home') return entry;
}

export function takeHomeEntry(client: PortalClient, userId: string) {
  const entry = peekHomeEntry(client, userId);
  entries.delete(client);
  return entry;
}

export function takePositioningEntry(client: PortalClient, userId: string) {
  const entry = currentEntry(client, userId);
  entries.delete(client);
  if (entry?.tab === 'positioning') return entry;
}

// Settings can mount after the topbar has finished. A profile update replaces even an in-flight read.
const ownCards = new WeakMap<PortalClient, {generation: number; userId: string; read: Promise<MemberCardData>}>();
export function loadOwnCard(client: PortalClient, userId: string, refresh = false) {
  const generation = client.sessionGeneration;
  if (refresh) dropMemberEntry(client);
  const cached = ownCards.get(client);
  if (!refresh && cached?.generation === generation && cached.userId === userId) return cached.read;
  const read = client.get<MemberCardData>(`/members/${userId}`);
  ownCards.set(client, {generation, userId, read});
  // A lazy page can mount after even a rejected header read has left ownCards.
  const entry = currentEntry(client, userId);
  if (entry) entry.card = read;
  void read.catch(() => {
    if (ownCards.get(client)?.read === read) ownCards.delete(client);
  });
  return read;
}
