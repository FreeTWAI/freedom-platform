// How the database layer behaves when PostgreSQL goes away under it. None of these tests needs a database:
// the driver's events and failures are raised by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, createRequestPool } from '../../packages/db/index.js';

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
