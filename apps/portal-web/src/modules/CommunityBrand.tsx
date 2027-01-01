import {communityLinks} from '../../../../modules/community-hub/index';
import {useLanguage} from '../language';

export function BrandPoster({ compact = false }: { compact?: boolean }) {
  return <div className={`brand-poster brand-poster-original${compact ? ' brand-poster-compact' : ''}`}><img src="/brand/freedom-workshop.webp" alt="自由工坊 — 自由創作，一起實現" width="1280" height="720" fetchPriority={compact ? 'auto' : 'high'}/></div>;
}

export {communityLinks};

export function CommunityLinks({collapsible = false}: {collapsible?: boolean}) {
  const {t}=useLanguage();
  const links = <nav aria-label={t('community.links')} data-guide-anchor={collapsible ? undefined : 'community:links'}>
    {communityLinks.map(link => <a key={link.url} href={link.url} aria-label={link.label+t('communityHub.newTab')}
      target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {link.label} <span aria-hidden="true">↗</span>
    </a>)}
  </nav>;
  if (collapsible) return <details className="card community-friends">
    <summary data-guide-anchor="community:links">{t('communityHub.friends')} ({communityLinks.length})</summary>
    <div className="community-footer">{links}</div>
  </details>;
  return <footer className="community-footer">
    <div><strong>{t('communityHub.friends')}</strong><p>{t('community.tagline')}</p></div>
    {links}
  </footer>;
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
