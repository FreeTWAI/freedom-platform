import {legacyHash, portalHash} from '../portal-route';

export type SettingsSection = 'profile' | 'public-page' | 'member-share' | 'visibility' | 'security';
const sections = {
  page: 'public-page', recognition: 'profile', avatar: 'profile', socialLinks: 'profile',
  privacy: 'visibility', cardSharing: 'member-share', security: 'security',
  connections: 'security', twoFactor: 'security', loginEmail: 'security', notifications: 'security',
} as const satisfies Record<string, SettingsSection>;

export type SettingsView = keyof typeof sections;
export const settingsHash = (view: SettingsView) => portalHash('account', '', `view=${view}`);
export function settingsView(hash: string): SettingsView | null {
  const [path, query] = legacyHash(hash).split('?');
  if (path !== '#account') return null;
  const view = new URLSearchParams(query).get('view');
  return view && Object.hasOwn(sections, view) ? view as SettingsView : null;
}

export function settingsSection(view: SettingsView | null) {
  return view ? sections[view] : null;
}

/** Reveal a nested disclosure after the shell moves focus. Never displace an active editor or dialog. */
export function revealSettingsView(details: HTMLDetailsElement | null, view: SettingsView, focusTarget?: HTMLElement | null) {
  if (!details) return;
  const doc = details.ownerDocument;
  const win = doc.defaultView!;
  const parent = details.parentElement?.closest('details');
  // A late feature flag can reveal a deep link after the user collapsed its parent.
  const reopening = parent && !parent.open;
  if (parent) parent.open = true;
  details.open = true;
  const frame = win.requestAnimationFrame(() => {
    if (!details.isConnected || !details.open || parent?.open === false || settingsView(win.location.hash) !== view) return;
    if (doc.querySelector('dialog[open],[aria-modal="true"]')) return;
    const target = focusTarget ?? details.querySelector('summary');
    const active = doc.activeElement;
    const onParent = reopening && active?.tagName === 'SUMMARY' && active.parentElement === parent;
    if (active === doc.body || active?.id === 'main-content' || active === target || onParent) target?.focus();
  });
  return () => win.cancelAnimationFrame(frame);
}
