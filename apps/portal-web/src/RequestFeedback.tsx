import {useSyncExternalStore} from 'react';
import {requestActivity} from './request-activity';
import {useLanguage} from './language';
import './RequestFeedback.css';

function subscribe(notify: () => void) {
  const unsubscribe = requestActivity.subscribe(notify);
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    unsubscribe();
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

function requestStatus() {
  const {pending, mutations} = requestActivity.snapshot();
  // ConnectionStatus owns the single offline banner and its layout inset.
  if (!navigator.onLine || !pending) return null;
  return mutations ? 'request.working' : 'request.reading';
}

/** Transport state complements the form's own ACK, error and retry controls. */
export function RequestFeedback() {
  const {t} = useLanguage();
  const status = useSyncExternalStore(subscribe, requestStatus, requestStatus);
  if (!status) return null;
  return <div className="request-feedback" role="status" aria-live="polite" aria-atomic="true">
    <span className="request-feedback-progress" aria-hidden="true"/>
    <span>{t(status)}</span>
  </div>;
}
