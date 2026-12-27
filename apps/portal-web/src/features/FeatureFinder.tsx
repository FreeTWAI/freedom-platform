import {useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {useLanguage} from '../language';
import type {ShareTarget} from '../share/share-targets';
import {destinations, filterDestinations, type Access, type Destination, type Group} from './destinations';
import type {PortalFeatureContext} from './types';
import './FeatureFinder.css';

type Props = Access & Pick<PortalFeatureContext, 'selectTab'> & {
  chooseShare: (target: ShareTarget) => void;
  disabled: boolean;
};

const icons: Record<Group | 'search' | 'close', string> = {
  search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  close: 'M6 6l12 12M6 18L18 6',
  quick: 'M12 2l2.9 6.3 6.9.8-5 4.8 1.3 7-6.1-3.5L5.9 21l1.3-7-5-4.8 6.9-.8z',
  projects: 'M9 5h-4v16h14V5h-4M9 3h6v4H9zM8 14l3 3 5-6',
  create: 'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
  connect: 'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M18 5q5 3 0 6',
  accountTools: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5zM8 11l3 3 5-6',
  personal: 'M3 4h18v16H3zM7 9h2M7 14h5M16 9h1M16 14h1',
  businessTools: 'M4 12v9h16v-9M2 9l3-6h14l3 6q-1 5-5 2-2 3-5 0-3 3-5 0-4 3-5-2M10 21v-6h4v6',
  automationTools: 'M6 6h12v12H6zM10 10h4v4h-4zM10 3v3m4-3v3m-4 12v3m4-3v3M3 10h3m-3 4h3m12-4h3m-3 4h3',
};
function Icon({name}: {name: keyof typeof icons}) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>;
}

export function FeatureFinder(props: Props) {
  const {t, language} = useLanguage();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.disabled) setOpen(false);
  }, [props.disabled]);
  useEffect(() => {
    function shortcut(event: globalThis.KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || trigger.current?.disabled) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]:not([hidden])')) return;
      event.preventDefault();
      trigger.current?.focus({preventScroll:true});
      setOpen(true);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  return <>
    <button type="button" className="finder-trigger" lang={language} ref={trigger} aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k" aria-label={t('nav.find')} title={t('nav.find')}
      disabled={props.disabled} onClick={() => setOpen(true)}>
      <Icon name="search"/><span>{t('nav.find')}</span>
      <kbd aria-hidden="true">{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
    </button>
    {open && !props.disabled && <FinderDialog {...props} dismiss={() => setOpen(false)}/>}
  </>;
}

function FinderDialog({site, canManageGuild, registeredTools, selectTab, chooseShare, dismiss}: Props & {dismiss: () => void}) {
  const {t} = useLanguage();
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const items = useMemo(() => destinations({site, canManageGuild, registeredTools}, t), [site, canManageGuild, registeredTools, t]);
  const matches = filterDestinations(items, query);
  const searching = !!query.trim();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus({preventScroll: true});
    // The on-screen keyboard may shrink only the visual viewport.
    const viewport = window.visualViewport;
    const measure = () => modal.style.setProperty('--finder-height', (viewport?.height ?? innerHeight) + 'px');
    measure();
    viewport?.addEventListener('resize', measure);
    return () => {
      viewport?.removeEventListener('resize', measure);
      modal.close();
    };
  }, []);

  function select(item: Destination) {
    // Close first so the native focus restoration cannot steal focus from the new page.
    dialog.current?.close();
    dismiss();
    if ('share' in item) chooseShare(item.share);
    else selectTab(item.tab, item.hash);
  }

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.target === input.current && event.key === 'Enter' && searching && matches.length) {
      event.preventDefault();
      select(matches[0]);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(results.current!.querySelectorAll('button'));
    if (!buttons.length) return;
    const index = buttons.findIndex(button => button === event.target);
    if (index < 0 && event.target !== input.current) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && index === 0) input.current?.focus();
    else if (event.key === 'ArrowUp') buttons.at(index < 0 ? -1 : index - 1)?.focus();
    else buttons[index + 1]?.focus();
  }

  const button = (item: Destination) => <button type="button" className="finder-option" key={item.id}
    onClick={() => select(item)}>
    {item.label}
    {searching && <span className="finder-context" aria-hidden="true">{t(`nav.${item.group}`)}</span>}
  </button>;
  return <dialog ref={dialog} className="feature-finder" aria-labelledby="finder-title" onCancel={dismiss}
    onKeyDown={handleKey} onClick={event => {if (event.target === event.currentTarget) dismiss();}}>
    <div className="finder-panel">
      <div className="finder-heading">
        <h2 id="finder-title">{t('nav.find')}</h2>
        <button type="button" aria-label={t('nav.dismiss')} onClick={dismiss}><Icon name="close"/></button>
      </div>
      <label className="finder-input">
        <Icon name="search"/>
        <input type="search" autoComplete="off" maxLength={80} ref={input}
          aria-label={t('nav.search')} placeholder={t('nav.example')} value={query}
          onChange={event => {setQuery(event.target.value); results.current?.scrollTo(0,0);}}/>
      </label>
      <div className="finder-results" ref={results}>
        <div role="status" aria-atomic="true">{searching && <p>{t('nav.results')} · {matches.length}
          {!matches.length && <> — {t('nav.searchHint')}</>}</p>}</div>
        {searching ? <div className="finder-matches">{matches.map(button)}</div> :
          Array.from(new Set(items.map(item => item.group)), group =>
            <section key={group} className={group === 'quick' ? 'finder-quick' : undefined}>
              <h3><Icon name={group}/>{t(`nav.${group}`)}</h3>
              <div className="finder-options">{items.filter(item => item.group === group).map(button)}</div>
            </section>)}
      </div>
    </div>
  </dialog>;
}
