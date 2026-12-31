import type {PortalClient} from '../api';
import type {RecentEventsRead} from '../share/RecentEvents';
import type {MemberCardData} from './Membership';

export type SkillGroup={id:string;label:string;options:{id:string;label:string}[]};
export async function loadDirectoryDefinition(client:PortalClient){const definition=await client.get<{capability_categories:SkillGroup[];equipment_categories:{options:{id:string;label:string}[]}[]}>('/assessment-definition');return {skills:definition.capability_categories,labels:Object.fromEntries([...definition.capability_categories,...definition.equipment_categories].flatMap(c=>c.options).map(o=>[o.id,o.label]))};}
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
type HomeEntry = {
  generation: number;
  userId: string;
  onboarding: HomeOnboarding;
  card?: Promise<MemberCardData>;
  events?: RecentEventsRead;
};
const homeEntries = new WeakMap<PortalClient, HomeEntry>();

export function offerHomeEntry(client: PortalClient, userId: string, onboarding: HomeOnboarding, events?: RecentEventsRead) {
  homeEntries.set(client, {generation: client.sessionGeneration, userId, onboarding, events});
}

export function dropHomeEntry(client: PortalClient) {
  homeEntries.delete(client);
}

export function peekHomeEntry(client: PortalClient, userId: string) {
  const entry = homeEntries.get(client);
  if (entry?.generation === client.sessionGeneration && entry.userId === userId) return entry;
}

export function takeHomeEntry(client: PortalClient, userId: string) {
  const entry = peekHomeEntry(client, userId);
  dropHomeEntry(client);
  return entry;
}

// Settings can mount after the topbar has finished. A profile update replaces even an in-flight read.
const ownCards = new WeakMap<PortalClient, {generation: number; userId: string; read: Promise<MemberCardData>}>();
export function loadOwnCard(client: PortalClient, userId: string, refresh = false) {
  const generation = client.sessionGeneration;
  if (refresh) dropHomeEntry(client);
  const cached = ownCards.get(client);
  if (!refresh && cached?.generation === generation && cached.userId === userId) return cached.read;
  const read = client.get<MemberCardData>(`/members/${userId}`);
  ownCards.set(client, {generation, userId, read});
  // The lazy home can mount after even a rejected header read has left ownCards.
  const entry = homeEntries.get(client);
  if (entry?.generation === generation && entry.userId === userId) entry.card = read;
  void read.catch(() => {
    if (ownCards.get(client)?.read === read) ownCards.delete(client);
  });
  return read;
}
