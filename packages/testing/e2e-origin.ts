import {parse} from 'pg-connection-string';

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
  if (!value) throw Error(message);
  try {
    const url = new URL(value);
    const overrides = ['host', 'port', 'hostaddr'].some(key => url.searchParams.has(key));
    if (!overrides && ['postgres:', 'postgresql:'].includes(url.protocol) && /^\/fp_[a-z0-9_]+$/.test(url.pathname)) {
      const {host, port} = parse(value);
      if (host === url.hostname && (host === '127.0.0.1' || host === 'localhost')
        && port === url.port && Number(port) > 0 && port !== '54339') return;
    }
  } catch {
    // Neither parser's error should expose the connection string.
  }
  throw Error(message);
}
