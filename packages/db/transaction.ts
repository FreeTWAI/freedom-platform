import type { Pool, PoolClient } from 'pg';

// Keep the guard on nested helper queries without modifying the pooled client.
function guardedClient(client: PoolClient, check: () => void): PoolClient {
  const query = (...args: unknown[]) => {
    check();
    return Reflect.apply(client.query, client, args);
  };
  return new Proxy(client, {
    get(target, key) {
      return key === 'query' ? query : Reflect.get(target, key);
    },
  });
}

/**
 * One transaction on one pooled client: BEGIN, `run`, COMMIT. On failure it
 * rolls back and rethrows the original error.
 *
 * pg-pool listens for client errors only while the client is idle. A backend
 * that dies under a checked-out client emits `error` on the client as well as
 * rejecting the query. The listener here absorbs that duplicate so it cannot
 * escape as an unhandled error event; the caller still receives the query error.
 *
 * When ROLLBACK itself fails, the transaction state of the client is unknown,
 * so the client is destroyed instead of going back to the pool. The rollback
 * error is attached as `cause` only when the original error has none. The
 * listener stays on a destroyed client: the socket close can arrive after
 * release(error).
 */
export async function transaction<T>(pool: Pool, run: (q: PoolClient) => Promise<T>, check?: () => void): Promise<T> {
  check?.();
  const q = await pool.connect();
  const absorbDisconnect = () => undefined;
  q.on('error', absorbDisconnect);
  const releaseHealthy = () => {
    q.removeListener('error', absorbDisconnect);
    q.release();
  };
  // Expiry during checkout leaves no transaction to roll back.
  try { check?.(); } catch (error) { releaseHealthy(); throw error; }
  try {
    await q.query('BEGIN');
    const client = check ? guardedClient(q, check) : q;
    const result = await run(client);
    await client.query('COMMIT');
    releaseHealthy();
    return result;
  } catch (error) {
    let rollbackError: unknown;
    try {
      await q.query('ROLLBACK');
    } catch (rollback) {
      rollbackError = rollback;
    }
    if (rollbackError !== undefined) {
      q.release(rollbackError instanceof Error ? rollbackError : new Error('Transaction rollback failed.'));
      if (error instanceof Error && error.cause === undefined) error.cause = rollbackError;
      throw error;
    }
    releaseHealthy();
    throw error;
  }
}
