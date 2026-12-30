import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { Pool } from 'pg';
import { getAfterResponseSignal, runAfterResponseWork } from '../../../modules/agent-commerce/operations/due-work.js';

// Track whole SDK operations as well as server handlers: an operation may not
// have dispatched yet, and an aborted caller may leave its handler running.
export function createRequestDrain() {
  const pending = new Set<Promise<unknown>>();
  return {
    track<T>(operation: Promise<T>): Promise<T> {
      pending.add(operation);
      void operation.then(() => pending.delete(operation), () => pending.delete(operation));
      return operation;
    },
    async drain(): Promise<void> {
      // Settling one operation can dispatch another. Original callers still
      // receive their original rejection; cleanup only waits for quiescence.
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}

// Pause the selected operation, fire the real runner's deadline callback, then
// observe the losing side through settlement. A missed hold must fail the test.
export function traceAfterResponse(pool: Pool, holdAfter?: (operation: string) => boolean) {
  const calls: {kind: string; at: number; aborted: boolean}[] = [];
  const record = (kind: string) => calls.push({kind, at: performance.now(), aborted: !!getAfterResponseSignal()?.aborted});
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  function hold() { entered(); return held; }

  const traced = {
    async connect() {
      record('connect');
      const client = await pool.connect();
      if (holdAfter?.('connect')) await hold();
      return {
        on: client.on.bind(client),
        removeListener: client.removeListener.bind(client),
        release(error?: Error | boolean) { record('release'); client.release(error); },
        async query(sql: string, args?: unknown[]) {
          record(sql);
          const result = await client.query(sql, args);
          if (holdAfter?.(sql)) await hold();
          return result;
        },
      };
    },
    query(...args: unknown[]) { record('query'); return Reflect.apply(pool.query, pool, args); },
  } as unknown as Pool;

  async function expire(work: () => Promise<unknown>, expectedLate: string[] = []) {
    let pending!: Promise<unknown>, signal!: AbortSignal, fire!: () => void;
    // Only intercept the synchronous timer registration, never the work's own timers.
    const timer = mock.method(globalThis, 'setTimeout', (callback: () => void) => { fire = callback; });
    let run: Promise<void>;
    try {
      run = runAfterResponseWork(async () => {
        signal = getAfterResponseSignal()!;
        pending = Promise.resolve().then(work);
        await pending;
      });
    } finally { timer.mock.restore(); }
    await Promise.race([started, run.then(() => assert.fail('work finished before the hold'))]);
    fire();
    await run;
    release();
    await pending;
    assert.equal(signal.aborted, true);
    assert.deepEqual(calls.filter(call => call.aborted).map(call => call.kind), expectedLate);
  }
  return {pool: traced, record, calls, hold, expire};
}
