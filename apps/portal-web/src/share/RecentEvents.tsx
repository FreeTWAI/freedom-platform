import {formatEventTime} from '../../../../packages/shared/event-time';
import {useEffect,useState} from 'react';
import type {PortalClient} from '../api';
type Feed={view?:'recent';items:Item[]};
type Item={event_id:string;title:string;starts_at:string;state?:string};

type Result = {items: Item[]; failed: boolean};
export type RecentEventsRead = {ready?: Result; promise: Promise<Result>};

// The signed-in home can start this read after onboarding, while its page code loads.
export function readRecentEvents(client?: PortalClient): RecentEventsRead {
  const load = client ? client.get<Feed>('/events?view=recent')
    : fetch('/api/v1/public/events', {credentials: 'omit', cache: 'no-store'}).then(async response => {
      if (!response.ok) throw Error('unavailable');
      return response.json() as Promise<Feed>;
    });
  const read: RecentEventsRead = {promise: load.then(feed => ({
    items: client && feed.view === 'recent' ? feed.items : feed.items.filter(e =>
      (!e.state || e.state === 'published') && Date.parse(e.starts_at) > Date.now()).slice(0, 6),
    failed: false,
  }), () => ({items: [], failed: true}))};
  void read.promise.then(result => { read.ready = result; });
  return read;
}

export function RecentEvents({client, initial}: {client?: PortalClient; initial?: RecentEventsRead}){
  const generation = client?.sessionGeneration;
  const [snapshot, setSnapshot] = useState(() => ({client, generation, result: initial?.ready}));
  useEffect(() => {
    if (initial?.ready && snapshot.result === initial.ready) return;
    let live = true;
    void (initial ?? readRecentEvents(client)).promise.then(result => {
      if (live && client?.sessionGeneration === generation) setSnapshot({client, generation, result});
    });
    return () => { live = false; };
  }, [client, generation, initial]);
  const result = snapshot.client === client && snapshot.generation === generation ? snapshot.result : undefined;
  const items = result?.items;
  if (!items?.length) return result?.failed ? <p role="status">活動暫時無法載入</p> : null;
 return <section className="card" aria-label="近期活動"><h2>近期活動</h2><ul>{items.map(e=><li key={e.event_id}><a href={'/events/'+e.event_id}>{e.title}</a><small> · {formatEventTime(e.starts_at)}</small></li>)}</ul></section>;
}
