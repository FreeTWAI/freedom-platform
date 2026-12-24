import {useEffect, useState, type RefObject} from 'react';
import {canonicalHash} from '../portal-route';
import type {TabId} from '../types';
import {SHARE_TARGETS, type ShareTarget} from './share-targets';

type Intent = {target: ShareTarget; hash: string};

/** Wait for the owning page to render its editor. Never publish, upload, or submit from navigation. */
export function useShareNavigation(
  main: RefObject<HTMLElement | null>,
  accepted: RefObject<string>,
  locationHash: string,
  selectTab: (tab: TabId, hash?: string) => void,
) {
  const [intent, setIntent] = useState<Intent | null>(null);
  const [failedHash, setFailedHash] = useState('');

  function chooseShare(target: ShareTarget) {
    const definition = SHARE_TARGETS[target];
    const tab = target === 'post' ? 'home' : definition.tab;
    const hash = canonicalHash(definition.hash ?? '#' + tab);
    selectTab(tab, hash);
    // If the member cancelled the leave prompt, do not act on the page that stayed.
    setFailedHash('');
    setIntent(accepted.current === hash ? {target, hash} : null);
  }

  useEffect(() => {
    if (!intent) return;
    const root = main.current;
    if (!root || intent.hash !== locationHash) {
      setIntent(null);
      return;
    }
    const definition = SHARE_TARGETS[intent.target];
    function settle() {
      if (!root || intent?.hash !== accepted.current) return;
      const opened = definition.editor && root.querySelector<HTMLElement>(definition.editor);
      const control = opened || root.querySelector<HTMLElement>(definition.selector);
      const ready = control && !control.matches(':disabled') && !control.closest('[hidden]');
      if (!ready && !root.querySelector('[role="alert"]')) return;
      observer.disconnect();
      setIntent(current => current === intent ? null : current);
      if (!ready) setFailedHash(locationHash);
      else if (definition.activate && !opened) control.click();
      else {
        control.scrollIntoView({block:'center',behavior:'instant'});
        control.focus({preventScroll:true});
      }
    }
    const observer = new MutationObserver(settle);
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden']});
    settle();
    return () => observer.disconnect();
  }, [intent, locationHash, main, accepted]);

  let shareStatus = '';
  if (intent) shareStatus = `正在開啟${SHARE_TARGETS[intent.target].label}…`;
  else if (failedHash && locationHash === failedHash) shareStatus = '分享入口暫時無法載入，請使用頁面的重新載入。';
  return {chooseShare, shareStatus};
}
