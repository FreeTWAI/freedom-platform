import { useEffect, useRef, useState } from 'react';
import type { ShareObjectType } from '../../../../modules/shares/types';
import type { PortalClient } from '../api';
import { shareKindLabel } from './share-labels';
import { GuildChip, objectGuilds, type ObjectGuild } from './object-guilds';
import './share.css';

type Item = { share_id: string; title: string; object_type: ShareObjectType; guild_key: string | null };
type Page = { items: Item[]; next_offset: number | null };
function validPage(page: Page) {
  return Array.isArray(page?.items) && (page.next_offset === null || Number.isSafeInteger(page.next_offset))
    && page.items.every(item => typeof item?.share_id === 'string' && typeof item.title === 'string'
      && typeof item.object_type === 'string' && Object.hasOwn(shareKindLabel, item.object_type)
      && (item.guild_key === null || typeof item.guild_key === 'string'));
}

export default function ObjectList({ client, type, guild_key, filters = false }: {
  client: PortalClient; type?: ShareObjectType; guild_key?: string; filters?: boolean;
}) {
  const generation = client.sessionGeneration;
  const [selectedType, setType] = useState(''), [selectedGuild, setGuild] = useState(''), [offset, setOffset] = useState(0);
  const [guildCatalog, setGuildCatalog] = useState<{ client: PortalClient; generation: number; items: ObjectGuild[] } | null>(null);
  const [page, setPage] = useState<(Page & { key: string; client: PortalClient }) | null>(null);
  const guilds = guildCatalog?.client === client && guildCatalog.generation === generation ? guildCatalog.items : null;
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const sequence = useRef(0);
  const objectType = type ?? (filters ? selectedType : ''), guildKey = guild_key ?? (filters ? selectedGuild : '');
  const key = JSON.stringify([generation, objectType, guildKey]);
  const visible = page?.client === client && page.key === key ? page : null;
  useEffect(() => {
    const controller = new AbortController();
    const ticket = ++sequence.current;
    setLoading(true); setError('');
    const query = new URLSearchParams({ offset: String(offset) });
    if (objectType) query.set('type', objectType);
    if (guildKey) query.set('guild_key', guildKey);
    const current = () => !controller.signal.aborted && ticket === sequence.current && generation === client.sessionGeneration;
    void client.get<Page>('/shares?' + query, { signal: controller.signal }).then(result => {
      if (!current()) return;
      if (!validPage(result)) throw new Error('暫時無法載入分享。');
      setPage(previous => ({ ...result, client, key, items: offset > 0 && previous?.client === client && previous.key === key
        ? [...previous.items, ...result.items.filter(item => !previous.items.some(old => old.share_id === item.share_id))] : result.items }));
    }).catch(cause => {
      if (current()) setError(cause instanceof Error ? cause.message : '暫時無法載入分享。');
    }).finally(() => {
      if (current()) setLoading(false);
    });
    // Guild labels are optional presentation metadata, not a prerequisite for
    // the authorized share page. The cache still shares one read per generation.
    void objectGuilds(client).then(items => {
      if (current()) setGuildCatalog({ client, generation, items });
    }).catch(() => {
      if (current()) setGuildCatalog(null);
    });
    return () => { controller.abort(); };
  }, [client, generation, objectType, guildKey, key, offset, retry]);
  return <div className="stack">
    {filters && <div className="actions">
      <label>分享類型<select aria-label="分享類型" value={selectedType} onChange={event => { setType(event.target.value); setOffset(0); }}>
        <option value="">全部</option>{Object.entries(shareKindLabel).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>分享公會<select aria-label="分享公會" value={selectedGuild} onChange={event => { setGuild(event.target.value); setOffset(0); }}>
        <option value="">全部</option>{guilds?.map(guild => <option value={guild.guild_key} key={guild.guild_key}>{guild.name}</option>)}
      </select></label>
    </div>}
    {error && <div><p role="alert">{error}</p><button className="btn btn-secondary btn-small" disabled={loading} onClick={() => setRetry(value => value + 1)}>重新載入分享</button></div>}
    {loading && <p role="status">正在載入分享…</p>}
    {visible && <>
      {!visible.items.length && <p className="muted">目前沒有分享。</p>}
      <ul>{visible.items.map(item => <li key={item.share_id}>
        <a className="object-list-title" href={`#shares/${item.share_id}`}>{item.title}</a>{' · '}<span>{shareKindLabel[item.object_type]}</span>{' · '}
        <GuildChip guildKey={item.guild_key} guilds={guilds} />
      </li>)}</ul>
      {visible.next_offset !== null && <button className="btn btn-secondary btn-small object-list-action" disabled={loading} onClick={() => setOffset(visible.next_offset!)}>載入更多</button>}
    </>}
  </div>;
}
