import {useContext} from 'react';
import thumbnails from './skill-book-thumbnails.json';
import {GitHubBookSocial,type OriginalSocialMetadata} from './GitHubSocial';
import {SkillBookStarGateContext} from './GitHubSocialContext';

type BookIdentity = { id?: string; book_id?: string; cover_url?: string };
type BookSource = BookIdentity & { source?:OriginalSocialMetadata; card?: {credit_role?: '維護'|'策展'}; original_cache?:OriginalSocialMetadata|null; upstream_url?: string; star_url?: string; repository_url: string; guide?: {credit_role?: '維護'|'策展'} };
type RepoCountInput = {
  id?: string;
  book_id?: string;
  upstream_url?: string | null;
  star_url?: string | null;
  repository_url?: string | null;
  source?: { url?: string | null };
  original_cache?: { url?: string | null } | null;
};

export function originalRepositoryKey(book: RepoCountInput): string {
  for (const candidate of [book.original_cache?.url, book.source?.url, book.upstream_url, book.star_url, book.repository_url]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' && url.hostname === 'github.com') {
        const cleanPath = url.pathname.replace(/\/$/, '').toLowerCase();
        if (/^\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(cleanPath)) return `github:${cleanPath}`;
      }
      return `url:${url.origin}${url.pathname.replace(/\/$/, '')}`.toLowerCase();
    } catch {}
  }
  return `book:${book.id ?? book.book_id ?? ''}`;
}

export function distinctOriginalRepoCount(books: readonly RepoCountInput[]): number {
  return new Set(books.map(originalRepositoryKey)).size;
}

export function skillBookCoverUrl(book: BookIdentity) {
  // Platform books and 社群技能書 share one cover format; see docs/design/*-art-manifest.json.
  if (book.cover_url && /^\/art\/(?:skills|community-skills)\/[a-z0-9-]+\.webp$/.test(book.cover_url)) return book.cover_url;
  const id = book.id ?? book.book_id;
  return id && /^[a-z0-9-]+$/.test(id) ? `/art/skills/${id}.webp` : null;
}

// Metrics and stars always credit the original author, independently of workshop forks.
export function skillBookStarUrl(book: BookSource) {
  try {
    const url = new URL(book.original_cache?.url ?? book.source?.url ?? book.upstream_url ?? book.star_url ?? book.repository_url);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port) return null;
    if (!/^\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+\/?$/i.test(url.pathname)) return null;
    return `https://github.com${url.pathname.replace(/\/$/, '')}`;
  } catch { return null; }
}

const originalWidths: Record<string, number> = thumbnails.originals;

export function SkillBookCover({ book, className = '', shelf = false }: { book: BookIdentity; className?: string; shelf?: boolean }) {
  const url = skillBookCoverUrl(book);
  if (!url) return null;
  const width = shelf && (book.cover_url ?? url) === url && originalWidths[url];
  // A 3:2 cover needs 72/90px before cropping to the 64×48/80×60 shelf boxes.
  return <img className={`skill-book-illustration ${className}`} src={url} alt="" width="768" height="512" loading="lazy" decoding="async"
    srcSet={width ? `${url.replace('/skills/', '/skills/thumbs/')} ${thumbnails.width}w, ${url} ${width}w` : undefined}
    sizes={width ? '(max-width: 600px) 72px, 90px' : undefined}/>;
}

export function SkillBookSourceAccount({book}:{book:BookSource}) {
  const repository=skillBookStarUrl(book),account=repository?new URL(repository).pathname.split('/')[1]:null;
  return account?<p className="field-hint">來源 GitHub 帳號：<a href={`https://github.com/${account}`} target="_blank" rel="noopener noreferrer">{account}</a>（Repo 擁有者帳號，不代表會員身分已核實。）</p>:<p>來源資訊請見原作連結。</p>;
}

export function SkillBookStar({ book,compact=false }: { book: BookSource;compact?:boolean }) {
  if(book.card&&!book.source&&!book.original_cache)return null;
  const url = skillBookStarUrl(book),id=book.id??book.book_id;
  return url&&id ? <GitHubBookSocial bookId={id} repositoryUrl={url} compact={compact} originalCache={book.original_cache??book.source??{url:null,original_author:null,stars:null}} sourceCredit={Boolean((book.card??book.guide)?.credit_role)}/> : null;
}

export function SkillBookStarGate({books}:{books:(BookSource&{title:string})[]}){
  const enabled=useContext(SkillBookStarGateContext);
  if(!enabled||!books.length)return null;
  const uniqueBooks=new Map(books.map(book=>[book.id??book.book_id,book]));
  return <section className="stack" aria-label="技能書 Star 前置條件">
    <p className="field-hint" role="status">領取技能書或晉升前，請先透過 GitHub 授權驗證並連結本人的帳號，為下列原作 Repo 加星。按空心星星可連結 GitHub 或一鍵 Star；連結本身不會替你加星。完成後重試加入或晉升，系統會即時向 GitHub 確認；未加星或無法確認時不會放行。</p>
    {Array.from(uniqueBooks.values(),book=><div key={book.id??book.book_id}><strong>{book.title}</strong><SkillBookStar book={book} compact/></div>)}
  </section>;
}
