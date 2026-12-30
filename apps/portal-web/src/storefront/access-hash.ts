export const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function consumeAccessHash(): { kind: 'none' } | { kind: 'valid'; token: string } | { kind: 'malformed' } {
  if (!window.location.hash.startsWith('#access=')) {
    return { kind: 'none' };
  }
  const raw = window.location.hash.slice('#access='.length);
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  if (ACCESS_TOKEN_PATTERN.test(raw)) {
    return { kind: 'valid', token: raw };
  }
  return { kind: 'malformed' };
}
