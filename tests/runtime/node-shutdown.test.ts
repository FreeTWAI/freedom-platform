// Graceful stop of the Node host (apps/platform-api/src/shutdown.ts), exercised against a real HTTP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createShutdown } from '../../apps/platform-api/src/shutdown.js';
import { runAfterResponseWork } from '../../modules/agent-commerce/operations/due-work.js';

const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

/** A real server whose `/slow` answer waits for `gate` and then needs the pool, like a request that queries late. */
async function host(deadlineMs?: number, endPool?: () => Promise<void>) {
  const events: string[] = [], gate = deferred();
  let poolEnded = false;
  const server = http.createServer(async (request, response) => {
    if (request.url === '/slow') await gate.promise;
    response.statusCode = poolEnded ? 500 : 200;
    response.end(poolEnded ? 'pool ended' : 'ok');
  });
  server.keepAliveTimeout = 60_000; // a client that keeps its connection must not be what ends the stop
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as AddressInfo;
  const agent = new http.Agent({ keepAlive: true });
  const get = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, agent, path }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => { events.push(`answer ${response.statusCode}`); resolve({ status: response.statusCode!, body }); });
    }).on('error', reject);
  });
  const errors: unknown[][] = [], original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  const shutdown = createShutdown({
    endPool: endPool ?? (async () => { events.push('pool end'); poolEnded = true; }),
    exit: code => { events.push(`exit ${code}`); },
    ...(deadlineMs === undefined ? {} : { deadlineMs }),
  });
  const cleanup = () => { console.error = original; agent.destroy(); server.closeAllConnections(); server.close(); };
  return { events, gate, get, track: shutdown.track, stop: () => shutdown.stop(server), errors, cleanup };
}

test('a request in flight when the stop begins is answered before the pool ends; the process then exits 0', async () => {
  const h = await host();
  try {
    assert.equal((await h.get('/fast')).status, 200); // leaves an idle keep-alive connection behind
    h.events.length = 0;
    const slow = h.get('/slow');
    await pause(50);
    const stopped = h.stop();
    await pause(150);
    assert.deepEqual(h.events, [], 'the pool must stay open while a request is in flight');
    await assert.rejects(h.get('/fast'), 'a stopping host accepts no new connection');
    h.gate.resolve();
    assert.deepEqual(await slow, { status: 200, body: 'ok' });
    // The client keeps its connection open after the answer; the stop ends it instead of waiting for the client.
    assert.equal(await Promise.race([stopped.then(() => 'stopped'), pause(5_000).then(() => 'still waiting')]), 'stopped');
    assert.deepEqual(h.events, ['answer 200', 'pool end', 'exit 0']);
    assert.deepEqual(h.errors, []);
  } finally { h.cleanup(); }
});

test('a second signal joins the stop already under way: the pool ends once and the process exits once', async () => {
  const h = await host();
  try {
    const first = h.stop(), second = h.stop();
    assert.equal(first, second);
    await Promise.all([first, second, h.stop()]);
    assert.deepEqual(h.events, ['pool end', 'exit 0']);
  } finally { h.cleanup(); }
});

test('work that a response left running finishes before the pool ends', async () => {
  const h = await host();
  try {
    const work = deferred();
    assert.equal(h.track(work.promise), work.promise);
    void h.track(Promise.reject(new Error('synthetic')).catch(() => undefined));
    const stopped = h.stop();
    await pause(150);
    assert.deepEqual(h.events, []);
    work.resolve();
    await stopped;
    assert.deepEqual(h.events, ['pool end', 'exit 0']);
  } finally { h.cleanup(); }
});

// Exercise the host's actual callback without starting the app or opening its database pool.
function runUntilWrapperTimeout(shutdown: Pick<ReturnType<typeof createShutdown>, 'track'>, work: () => Promise<void>) {
  const source = readFileSync(new URL('../../apps/platform-api/src/server.ts', import.meta.url), 'utf8');
  const callback = source.slice(source.indexOf('const afterResponse ='), source.indexOf('const runtime = nodeRuntime'));
  let wrapper!: Promise<void>;
  runInNewContext(transformSync(callback + '\nafterResponse(work);', { loader: 'ts' }).code, {
    shutdown, work, console,
    runAfterResponseWork: (task: typeof work) => wrapper = runAfterResponseWork(task, 10),
  });
  return wrapper;
}

test('the Node host keeps the pool open for work that outlives its response wrapper', async () => {
  const h = await host(1000);
  try {
    await runUntilWrapperTimeout(h, async () => { await h.gate.promise; h.events.push('work finished'); });
    const stopped = h.stop();
    await pause(20);
    assert.deepEqual(h.events, [], 'the wrapper timeout must not release the pool');
    h.gate.resolve();
    await stopped;
    assert.deepEqual(h.events, ['work finished', 'pool end', 'exit 0']);
  } finally { h.cleanup(); }
});

test('the Node host shutdown deadline cuts off work that never settles after the wrapper timeout', async () => {
  const h = await host(50);
  try {
    await runUntilWrapperTimeout(h, () => h.gate.promise);
    void h.stop();
    await pause(100);
    assert.deepEqual(h.events, ['exit 1']);
    assert.deepEqual(h.errors, [['shutdown_deadline_exceeded']]);
  } finally { h.cleanup(); }
});

test('a stop that cannot finish is cut off at the deadline: connections are dropped and the process exits 1', async () => {
  const h = await host(120);
  try {
    const slow = h.get('/slow'); // never released: the handler stays in flight
    await pause(50);
    const failed = assert.rejects(slow, 'the dropped connection fails the request');
    void h.stop();
    await failed;
    await pause(50);
    assert.equal(h.events[0], 'exit 1', 'the deadline exits before any later cleanup step');
    assert.deepEqual(h.errors, [['shutdown_deadline_exceeded']]);
    h.gate.resolve();
    await pause(50);
    assert.deepEqual(h.events.filter(event => event.startsWith('exit')), ['exit 1'], 'a late finish must not exit a second time');
  } finally { h.cleanup(); }
});

test('a failed cleanup step exits 1 with one fixed log line', async () => {
  const h = await host(undefined, async () => { throw new Error('postgres://synthetic-user@synthetic-host/synthetic-db'); });
  try {
    await h.stop();
    assert.deepEqual(h.events, ['exit 1']);
    assert.deepEqual(h.errors, [['shutdown_failed']]);
  } finally { h.cleanup(); }
});
