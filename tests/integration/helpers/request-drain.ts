import assert from 'node:assert/strict';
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

// Observe the losing side of the timeout race through actual settlement.
export function traceAfterResponse(pool: Pool) {
  const calls: {kind: string; at: number; aborted: boolean}[] = [];
  const record = (kind: string) => calls.push({kind, at: performance.now(), aborted: !!getAfterResponseSignal()?.aborted});
  const traced = {
    connect() { record('connect'); return pool.connect(); },
    query(...args: unknown[]) { record('query'); return Reflect.apply(pool.query, pool, args); },
  } as Pool;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  async function expire(work: () => Promise<unknown>, unblock: () => unknown = release) {
    let pending!: Promise<unknown>;
    let signal!: AbortSignal;
    await runAfterResponseWork(async () => {
      signal = getAfterResponseSignal()!;
      await (pending = work());
    }, 300);
    await unblock();
    await pending;
    assert.equal(signal.aborted, true);
    assert.deepEqual(calls.filter(call => call.aborted).map(call => call.kind), []);
  }
  return {pool: traced, record, calls, held, expire};
}
