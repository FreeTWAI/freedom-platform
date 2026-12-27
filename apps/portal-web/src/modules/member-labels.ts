import type {PortalClient} from '../api';

export type SkillGroup={id:string;label:string;options:{id:string;label:string}[]};
export async function loadDirectoryDefinition(client:PortalClient){const definition=await client.get<{capability_categories:SkillGroup[];equipment_categories:{options:{id:string;label:string}[]}[]}>('/assessment-definition');return {skills:definition.capability_categories,labels:Object.fromEntries([...definition.capability_categories,...definition.equipment_categories].flatMap(c=>c.options).map(o=>[o.id,o.label]))};}
export async function loadLabels(client:PortalClient){return (await loadDirectoryDefinition(client)).labels;}

// Home and its lazy recommendations share one definition per login, including in-flight reads.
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
