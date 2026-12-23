// How the database layer behaves when PostgreSQL goes away under it. None of these tests needs a database:
// the driver's events and failures are raised by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import { createPool, createRequestPool, transaction } from '../../packages/db/index.js';
import { isolatedTransaction } from '../../packages/resource-scopes/tenant-transaction.js';

const UNREACHABLE = 'postgresql://member:not-a-real-secret@127.0.0.1:1/none';

test('an idle client error on a factory pool is logged as one fixed line and does not throw', async t => {
  for (const pool of [createPool(UNREACHABLE), createRequestPool(UNREACHABLE)]) {
    const logged = t.mock.method(console, 'error', () => {});
    // What pg-pool emits after PostgreSQL restarts: the message can name the host, the role or the database.
    const restart = Object.assign(new Error('terminating connection for member@db.internal'), { code: '57P01' });
    assert.doesNotThrow(() => pool.emit('error', restart, {}));
    assert.doesNotThrow(() => pool.emit('error', Object.assign(new Error('socket hang up'), { code: { nested: 'object' } }), {}));
    assert.deepEqual(logged.mock.calls.map(call => call.arguments), [['database_idle_client_error', '57P01'], ['database_idle_client_error', 'unknown']]);
    logged.mock.restore();
    await pool.end();
  }
});

// A client as the pool hands it out: an event emitter with query and release. `fail` names the statement that rejects.
function checkedOutClient(fail?: 'ROLLBACK') {
  const client = Object.assign(new EventEmitter(), {
    statements: [] as string[],
    releases: [] as unknown[],
    async query(sql: string) { client.statements.push(sql); if (sql === fail) throw new Error(`${sql} failed`); return { rows: [] }; },
    release(error?: Error) { client.releases.push(error); },
  });
  return { client, pool: { connect: async () => client } as unknown as Pool };
}

test('a transaction absorbs the error event of its checked-out client and still reports the failed work', async () => {
  const { client, pool } = checkedOutClient();
  const lost = new Error('Connection terminated unexpectedly');
  await assert.rejects(transaction(pool, async () => {
    // pg emits `error` on the client as well as rejecting the pending query when the backend dies.
    assert.doesNotThrow(() => client.emit('error', lost));
    throw lost;
  }), error => error === lost);
  assert.deepEqual(client.statements, ['BEGIN', 'ROLLBACK']);
  assert.deepEqual(client.releases, [undefined]);
  assert.equal(client.listenerCount('error'), 0, 'a client returned to the pool carries no leftover listener');
});

test('a transaction whose ROLLBACK fails destroys the client and keeps the original error', async () => {
  const { client, pool } = checkedOutClient('ROLLBACK');
  const original = new Error('the work failed');
  await assert.rejects(transaction(pool, async () => { throw original; }), error => error === original);
  assert.equal((original.cause as Error).message, 'ROLLBACK failed');
  assert.equal(client.releases.length, 1);
  assert.equal((client.releases[0] as Error).message, 'ROLLBACK failed', 'release(error) makes the pool discard the client');
  assert.doesNotThrow(() => client.emit('error', new Error('socket closed late')), 'a late socket error on the destroyed client stays absorbed');
});

test('a transaction commits, returns the result and releases a clean client once', async () => {
  const { client, pool } = checkedOutClient();
  assert.equal(await transaction(pool, async q => { await q.query('SELECT 1'); return 7; }), 7);
  assert.deepEqual(client.statements, ['BEGIN', 'SELECT 1', 'COMMIT']);
  assert.deepEqual(client.releases, [undefined]);
  assert.equal(client.listenerCount('error'), 0);
});

test('tenant-scoped code runs the same transaction lifecycle', () => {
  assert.equal(isolatedTransaction, transaction);
});
