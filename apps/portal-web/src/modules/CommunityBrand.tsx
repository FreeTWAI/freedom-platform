import {communityLinks} from '../../../../modules/community-hub/index';
import {useLanguage} from '../language';

function posterSources(widths: number[]) {
  return [...widths.map(width => `/brand/freedom-workshop-${width}.webp ${width}w`), '/brand/freedom-workshop.webp 1280w'].join(', ');
}
export const compactSources = posterSources([64, 128, 160, 192, 220, 320, 352, 440, 660]);

// Image widths exclude the 1px border on each side of the poster.
const posterSizes = {
  card: 'min(278px, 100vw - 1.5rem - 2px)',
  main: 'min(318px, 100vw - 26px)',
  callback: 'min(318px, 100vw - 4rem - 32px)',
  liff: '(max-width: 420px) min(318px, 100vw - 4rem - 32px), min(318px, 100vw - 4rem - 44px)',
  welcome: '(max-width: 520px) calc(clamp(4.5rem, 25vw, 8rem) - 2px), 318px',
};

export function BrandPoster({ compact = false, slot }: { compact?: boolean; slot?: keyof typeof posterSizes }) {
  return <div className={`brand-poster brand-poster-original${compact ? ' brand-poster-compact' : ''}`}><img src="/brand/freedom-workshop.webp" srcSet={slot && compactSources} sizes={slot && posterSizes[slot]} alt="自由工坊 — 自由創作，一起實現" width="1280" height="720" fetchPriority={compact ? 'auto' : 'high'}/></div>;
}

export {communityLinks};

export function CommunityLinks() {
  const {t}=useLanguage();
  return <footer className="community-footer"><div><strong>自由工坊</strong><p>{t('community.tagline')}</p></div><nav aria-label={t('community.links')} data-guide-anchor="community:links">{communityLinks.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{link.label} <span aria-hidden="true">↗</span></a>)}</nav></footer>;
}

export function PolicyLinks({context}:{context:'join'|'footer'|'share'}){
  const {t}=useLanguage();
  const newTab=context!=='footer';
  const link=(kind:'rules'|'privacy')=>{
    const label=t(kind==='rules'?'policy.rules':'policy.privacy');
    return <a href={'/'+kind} hrefLang="zh-Hant" target={newTab?'_blank':undefined}
      rel={newTab?'noopener noreferrer':undefined}
      aria-label={newTab?label+t('communityHub.newTab'):undefined}>{label}</a>;
  };
  return <p className="field-hint">{context==='join'
    ? <>{t('policy.join')}{link('rules')}{t('policy.and')}{link('privacy')}{t('policy.end')}</>
    : <>{link('rules')} · {link('privacy')}</>}</p>;
}
