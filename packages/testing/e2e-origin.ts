/** Each audit worktree may bind its own localhost port and isolated DB schema. */
export function e2ePort(value: string | undefined = process.env.FREEDOM_E2E_PORT): number {
  if (value === undefined) return 4311;
  if (!/^\d{4,5}$/.test(value)) throw Error('FREEDOM_E2E_PORT must be a localhost test port.');
  const port = Number(value);
  if (port < 1024 || port > 65535 || port === 4310 || port === 4312) {
    throw Error('FREEDOM_E2E_PORT must not use a deployed service port.');
  }
  return port;
}

export function e2eOrigin(): string {
  return `http://127.0.0.1:${e2ePort()}`;
}

/** Shared by the local parallel runner and fixtures that write synthetic platform records. */
export function requireDisposableDatabase(value: string | undefined) {
  const message = 'Set TEST_DATABASE_URL to a disposable loopback PostgreSQL database named fp_* outside the demo port 54339.';
  let url: URL;
  try { url = new URL(value ?? ''); } catch { throw Error(message); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname)
    || url.port === '54339' || !/^\/fp_[a-z0-9_]+$/.test(url.pathname)) throw Error(message);
}
