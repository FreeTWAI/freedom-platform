import type { Showcase } from '../types';
import { authoringDraftState } from './authoring-drafts';

export function reconcilePublishedShowcase(userId: string, items: Showcase[], observed?: Showcase | null, complete = true) {
  const published = authoringDraftState<Showcase | null>(userId, 'showcase:published', null);
  const previous = published.read();
  // A read begun before a new publication cannot invalidate its later receipt.
  if (observed !== undefined && previous !== observed) return;
  if (previous) {
    const found = items.find(item => item.showcase_id === previous.showcase_id);
    // Absence from a partial page is not evidence that a publication vanished.
    if (found || complete) published.write(found ?? null);
  }
}
