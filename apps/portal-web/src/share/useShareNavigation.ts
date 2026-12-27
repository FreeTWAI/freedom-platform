import {useEffect, useState, type RefObject} from 'react';
import {canonicalHash} from '../portal-route';
import type {TabId} from '../types';
import {SHARE_TARGETS, type ShareTarget} from './share-targets';

type Intent = {target: ShareTarget; hash: string; failed?: boolean};

/** Wait for the owning page to render its editor. Never publish, upload, or submit from navigation. */
export function useShareNavigation(
  main: RefObject<HTMLElement | null>,
  accepted: RefObject<string>,
  locationHash: string,
  selectTab: (tab: TabId, hash?: string) => void,
) {
  const [intent, setIntent] = useState<Intent | null>(null);

  function chooseShare(target: ShareTarget) {
    const definition = SHARE_TARGETS[target];
    const tab = target === 'post' ? 'home' : definition.tab;
    const hash = canonicalHash(definition.hash ?? '#' + tab);
    selectTab(tab, hash);
    // If the member cancelled the leave prompt, do not act on the page that stayed.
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
    let activated = false;
    const settle = () => {
      if (!root || intent.hash !== accepted.current) return;
      const opened = definition.editor && root.querySelector<HTMLElement>(definition.editor);
      const control = opened || (!activated && root.querySelector<HTMLElement>(definition.selector));
      const ready = control && !control.matches(':disabled') && !control.closest('[hidden]');
      if (!ready) {
        if (!intent.failed && root.querySelector('[role="alert"]')) {
          setIntent(current => current === intent ? {...intent, failed:true} : current);
        }
        return;
      }
      // The launcher and the editor may mount in separate renders. Click only once.
      if (!intent.failed && definition.activate && definition.editor && !opened) {
        activated = true;
        control.click();
        return;
      }
      observer.disconnect();
      setIntent(current => current === intent ? null : current);
      // A manual retry can clear the warning but must not replay the original click.
      if (intent.failed) return;
      if (definition.activate && !opened) control.click();
      else {
        control.scrollIntoView({block:'center',behavior:'instant'});
        control.focus({preventScroll:true});
      }
    };
    const observer = new MutationObserver(settle);
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden']});
    settle();
    return () => observer.disconnect();
  }, [intent, locationHash, main, accepted]);

  let shareStatus = '';
  if (intent?.hash === locationHash) {
    shareStatus = intent.failed ? '分享入口暫時無法載入，請使用頁面的重新載入。' : `正在開啟${SHARE_TARGETS[intent.target].label}…`;
  }
  return {chooseShare, shareStatus};
}
