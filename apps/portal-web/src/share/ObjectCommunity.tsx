import { useEffect, useRef, useState } from 'react';
import { ApiError, type PortalClient } from '../api';
import { useModuleMutation } from '../modules/shared';
import { GuildChip, objectGuilds, type ObjectGuild } from './object-guilds';

type Author = { user_id: string; display_name: string };
type Overview = { guild_key: string | null; can_categorize: boolean; can_uncategorize: boolean; leader: Author; group: { member_count: number; joined: boolean; is_leader: boolean }; forum: { topic_count: number } };
type Member = Author & { role: 'leader' | 'member'; joined_at: string };
type Topic = { post_id: string; title: string; author: Author; created_at: string; reply_count: number };
type Reply = { post_id: string; body: string; author: Author; created_at: string; can_remove: boolean };
type Page<T> = { items: T[]; next_offset: number | null };
type Detail = Reply & { title: string; replies: Page<Reply> };
const date = (value: string) => new Date(value).toLocaleString('zh-TW');

function validOverview(info: Overview) {
  return typeof info?.leader?.display_name === 'string' && (info.guild_key === null || typeof info.guild_key === 'string')
    && typeof info.can_categorize === 'boolean' && typeof info.can_uncategorize === 'boolean'
    && Number.isSafeInteger(info.group?.member_count) && typeof info.group.joined === 'boolean'
    && typeof info.group.is_leader === 'boolean' && Number.isSafeInteger(info.forum?.topic_count);
}
function validPage<T>(page: Page<T> | null, valid: (item: T) => boolean) {
  return Array.isArray(page?.items) && (page.next_offset === null || Number.isSafeInteger(page.next_offset))
    && page.items.every(valid);
}
function validPost(post: Topic | Reply) {
  return typeof post?.post_id === 'string' && typeof post.author?.display_name === 'string' && typeof post.created_at === 'string';
}
function validReply(reply: Reply) {
  return validPost(reply) && typeof reply.body === 'string' && typeof reply.can_remove === 'boolean';
}
function validTopics(page: Page<Topic>) {
  return validPage(page, item => validPost(item) && typeof item.title === 'string' && Number.isSafeInteger(item.reply_count));
}
function validMembers(page: Page<Member>) {
  return validPage(page, member => typeof member?.user_id === 'string' && typeof member.display_name === 'string'
    && (member.role === 'leader' || member.role === 'member'));
}
function validDetail(post: Detail) {
  return validReply(post) && typeof post.title === 'string' && validPage(post.replies, validReply);
}

export default function ObjectCommunity({ client, id, deferred }: { client: PortalClient; id: string; deferred?: boolean }) {
  const base = `/shares/${id}`, generation = client.sessionGeneration;
  const live = useRef(false), sequence = useRef(0);
  const [overview, setOverview] = useState<Overview | null>(null), [unavailable, setUnavailable] = useState(false);
  const [guilds, setGuilds] = useState<ObjectGuild[] | null>(null), [draftCategory, setCategory] = useState<string | null>(null);
  const category = draftCategory ?? overview?.guild_key ?? '';
  const [members, setMembers] = useState<Page<Member> | null>(null), [memberOffset, setMemberOffset] = useState(0);
  const [topics, setTopics] = useState<Page<Topic> | null>(null), [topicOffset, setTopicOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null), [detail, setDetail] = useState<Detail | null>(null), [replyOffset, setReplyOffset] = useState(0);
  const [creating, setCreating] = useState(false), [title, setTitle] = useState(''), [body, setBody] = useState(''), [reply, setReply] = useState('');
  const [readError, setReadError] = useState(''), [reading, setReading] = useState(false), [notice, setNotice] = useState('');
  const { mutate, busy, error, lastFailureUnknown } = useModuleMutation(client);
  const retry = useRef<(() => Promise<void>) | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [detail?.post_id]);
  const frozen = busy || reading || lastFailureUnknown;
  const current = () => live.current && generation === client.sessionGeneration;
  const failure = (cause: unknown) => {
    if (!current()) return;
    if (cause instanceof ApiError && cause.status === 404) {
      setOverview(null); setMembers(null); setTopics(null); setDetail(null); setUnavailable(true);
    } else setReadError(cause instanceof Error ? cause.message : '暫時無法載入討論。');
  };
  async function get<T>(path: string, valid: (value: T) => boolean) {
    const value = await client.get<T>(base + path);
    if (!valid(value)) throw new Error('暫時無法載入討論。');
    return value;
  }
  const getTopics = (offset: number) => get(`/forum/topics?offset=${offset}`, validTopics);
  const getMembers = (offset: number) => get(`/group/members?offset=${offset}`, validMembers);
  const getDetail = (topic: string, offset: number) => get(`/forum/topics/${topic}?offset=${offset}`, validDetail);
  async function read<T>(request: () => Promise<T>, apply: (value: T) => void, topic?: string | null, topicsAt = topicOffset) {
    const ticket = ++sequence.current;
    const latest = () => current() && ticket === sequence.current;
    setReading(true); setReadError('');
    try {
      const value = await request();
      if (!latest()) return;
      setCategory(null);
      apply(value);
    } catch (cause) {
      if (!latest()) return;
      if (cause instanceof ApiError && cause.code === 'forum_post_not_found' && topic) {
        setSelected(null); setDetail(null); setNotice('找不到這則討論。');
        void load(null, topicsAt, 0);
      } else failure(cause);
    }
    finally { if (latest()) setReading(false); }
  }
  function load(topic: string | null = selected, topicsAt = topicOffset, repliesAt = replyOffset, membersAt = memberOffset, showMembers = members !== null) {
    return read(() => Promise.all([
      get('/community', validOverview), getTopics(topicsAt),
      showMembers ? getMembers(membersAt) : null, topic ? getDetail(topic, repliesAt) : null,
      objectGuilds(client).catch(() => null),
    ]), ([info, list, people, post, catalog]) => {
      setGuilds(previous => catalog ?? previous);
      setUnavailable(false); setOverview(info); setTopics(list); setMembers(people); setDetail(post);
      setSelected(topic); setTopicOffset(topicsAt); setReplyOffset(repliesAt); setMemberOffset(membersAt);
    }, topic, topicsAt);
  }
  function loadMembers(offset: number) {
    return read(() => getMembers(offset), page => { setMembers(page); setMemberOffset(offset); });
  }
  function loadTopics(offset: number) {
    return read(() => getTopics(offset), page => { setTopics(page); setTopicOffset(offset); });
  }
  function loadTopic(topic: string, offset: number) {
    return read(() => getDetail(topic, offset), post => {
      setDetail(post); setSelected(topic); setReplyOffset(offset);
    }, topic);
  }
  useEffect(() => {
    live.current = true; void load(null, 0, 0, 0, false);
    return () => { live.current = false; sequence.current++; };
  }, [client, id, generation]);
  async function change<T>(path: string, payload: unknown, success: (result: T) => Promise<void>) {
    retry.current = () => change(path, payload, success);
    const result = await mutate<T>(path, payload);
    if (!current()) return;
    if (result === undefined) {
      if (path === base + '/category') await load();
      return;
    }
    retry.current = null; await success(result);
  }
  async function membership() {
    if (!overview || frozen) return;
    await change(base + `/group/${overview.group.joined ? 'leave' : 'join'}`, {}, async () => { setNotice('群組已更新。'); await load(); });
  }
  async function publish(isReply: boolean) {
    if (busy || reading) return;
    await change<{ post_id: string }>(base + (isReply ? `/forum/topics/${selected}/replies` : '/forum/topics'), isReply ? { body: reply } : { title, body }, async result => {
      if (isReply) { setReply(''); await load(selected, topicOffset, 0); }
      else { setTitle(''); setBody(''); setCreating(false); await load(result.post_id, 0, 0); }
      if (current()) setNotice(isReply ? '回覆已送出。' : '討論已建立。');
    });
  }
  async function remove(post: string) {
    if (frozen || !window.confirm('確定移除這則討論？')) return;
    await change(base + `/forum/posts/${post}/remove`, {}, async () => {
      setNotice('討論已移除。');
      if (post === selected) { setDetail(null); setSelected(null); await load(null, 0, 0); }
      else await load(selected, topicOffset, 0);
    });
  }
  if (unavailable) return null;
  return <section className="object-community stack" aria-label="分享社群">
    {readError && <p role="alert">{readError}</p>}{error && !lastFailureUnknown && <p role="alert">{error}</p>}
    {lastFailureUnknown && <div><p role="status">送出結果尚未確認，請用原內容重試。</p><button className="btn btn-secondary btn-small" disabled={busy || reading} onClick={() => void retry.current?.()}>重試原操作</button></div>}
    {notice && <p role="status">{notice}</p>}
    {!overview ? <><p role="status">正在載入分享社群…</p><button className="btn btn-secondary btn-small" disabled={reading} onClick={() => void load()}>重新載入</button></> : <>
      <p>公會長：{overview.leader.display_name}</p>
      <div className="share-actions"><GuildChip guildKey={overview.guild_key} guilds={guilds} /></div>
      {!deferred && overview.can_categorize ? <form className="share-actions" onSubmit={event => {
        event.preventDefault();
        if (!frozen) void change(base + '/category', { guild_key: category || null }, async () => { await load(); if (current()) setNotice('分類已更新。'); });
      }}>
        <label>分享分類<select aria-label="分享分類" value={category} disabled={frozen} onChange={event => setCategory(event.target.value)}>
          <option value="">不分類</option>{guilds?.map(guild => <option key={guild.guild_key} value={guild.guild_key}>{guild.name}</option>)}
          {overview.guild_key && !guilds?.some(guild => guild.guild_key === overview.guild_key) && <option value={overview.guild_key}>{overview.guild_key}</option>}
        </select></label>
        <button className="btn btn-secondary btn-small" disabled={frozen}>儲存分類</button>
      </form> : !deferred && overview.can_uncategorize && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => {
        if (!frozen) void change(base + '/category', { guild_key: null }, async () => { await load(); if (current()) setNotice('已移出公會。'); });
      }}>移出公會</button>}
      <section className="object-community-panel stack" aria-label="分享群組">
        <h3>群組</h3>
        <div className="share-actions"><span>成員 {overview.group.member_count} 人</span>
          {overview.group.is_leader ? <span className="muted">已加入 · 公會長</span> : <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void membership()}>{overview.group.joined ? '退出' : '加入'}</button>}
          <button className="btn btn-secondary btn-small" disabled={frozen} aria-expanded={members !== null} onClick={() => { if (members) setMembers(null); else void loadMembers(0); }}>{members ? '收合成員' : '查看成員'}</button>
        </div>
        {members && <><ul className="object-member-list">{members.items.map(member => <li key={member.user_id}>{member.display_name}{member.role === 'leader' && ' · 公會長'}</li>)}</ul>
          <div className="share-actions">{memberOffset > 0 && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadMembers(Math.max(0, memberOffset - 20))}>上一頁成員</button>}
            {members.next_offset !== null && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadMembers(members.next_offset!)}>下一頁成員</button>}</div></>}
      </section>
      <section className="object-community-panel stack" aria-label="分享討論區">
        <h3>討論區 · {overview.forum.topic_count} 則討論</h3>
        <div className="share-actions"><button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => { setCreating(true); setSelected(null); setDetail(null); }}>新增討論</button>
          {readError && <button className="btn btn-secondary btn-small" disabled={busy || reading} onClick={() => void load()}>重讀討論</button>}</div>
        {reading && <p role="status">正在載入討論…</p>}
        {topics && !topics.items.length && <p className="muted">目前沒有討論。</p>}
        {creating && <form className="stack" onSubmit={event => { event.preventDefault(); void publish(false); }}>
          <label>討論標題<input autoFocus required maxLength={120} value={title} disabled={busy || lastFailureUnknown} onChange={event => setTitle(event.target.value)} /></label>
          <label>討論內容<textarea required maxLength={6000} rows={5} value={body} disabled={busy || lastFailureUnknown} onChange={event => setBody(event.target.value)} /></label>
          <div className="share-actions"><button className="btn btn-primary btn-small" disabled={busy || reading}>建立討論</button><button type="button" className="btn btn-secondary btn-small" disabled={frozen} onClick={() => setCreating(false)}>收合，保留草稿</button></div>
        </form>}
        {detail && <article className="object-forum-topic stack" aria-label="討論內容">
          <h4 ref={heading} tabIndex={-1}>{detail.title}</h4><p className="muted">{detail.author.display_name} · {date(detail.created_at)}</p><p className="object-forum-body">{detail.body}</p>
          {!deferred && detail.can_remove && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void remove(detail.post_id)}>移除討論</button>}
          {detail.replies.items.map(item => <section className="object-forum-reply" key={item.post_id} aria-label="討論回覆"><p className="muted">{item.author.display_name} · {date(item.created_at)}</p><p className="object-forum-body">{item.body}</p>
            {!deferred && item.can_remove && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void remove(item.post_id)}>移除回覆</button>}</section>)}
          <div className="share-actions">{replyOffset > 0 && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadTopic(selected!, Math.max(0, replyOffset - 20))}>上一頁回覆</button>}
            {detail.replies.next_offset !== null && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadTopic(selected!, detail.replies.next_offset!)}>下一頁回覆</button>}</div>
          <form className="stack" onSubmit={event => { event.preventDefault(); void publish(true); }}><label>回覆討論<textarea required maxLength={6000} rows={4} value={reply} disabled={busy || lastFailureUnknown} onChange={event => setReply(event.target.value)} /></label>
            <button className="btn btn-primary btn-small" disabled={busy || reading}>送出回覆</button></form>
          <button className="btn btn-secondary btn-small object-list-action" disabled={frozen} onClick={() => { setSelected(null); setDetail(null); }}>返回討論列表</button>
        </article>}
        <ul className="object-topic-list">{topics?.items.map(topic => <li key={topic.post_id}>
          <button className="btn btn-secondary btn-small object-topic-select" disabled={frozen} onClick={() => { setCreating(false); setDetail(null); void loadTopic(topic.post_id, 0); }}>{topic.title}</button>
          <span className="muted">{topic.author.display_name} · {date(topic.created_at)} · {topic.reply_count} 則回覆</span>
        </li>)}</ul>
        <div className="share-actions">{topicOffset > 0 && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadTopics(Math.max(0, topicOffset - 20))}>上一頁討論</button>}
          {topics?.next_offset != null && <button className="btn btn-secondary btn-small" disabled={frozen} onClick={() => void loadTopics(topics.next_offset!)}>下一頁討論</button>}</div>
      </section>
    </>}
  </section>;
}
