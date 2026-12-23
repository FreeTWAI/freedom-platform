/** The part of `node:http`'s Server that a graceful stop uses. */
export interface DrainableServer {
  close(done: (error?: Error) => void): unknown;
  closeIdleConnections(): void;
  closeAllConnections(): void;
}

export interface ShutdownOptions {
  endPool: () => Promise<void>;
  exit: (code: number) => void;
  /** Must stay below the service manager's stop timeout; the systemd units allow 30 seconds. */
  deadlineMs?: number;
}

/**
 * Graceful stop for the Node host. `stop(server)` refuses new connections, lets the requests in flight and the
 * work their responses left running finish, ends the database pool, then exits 0. Ending the pool first would
 * fail every request that still needs a client.
 *
 * The first call does the work and later calls return the same promise, so a second signal cannot end the pool
 * twice. If the sequence has not finished at the deadline the remaining connections are dropped and the process
 * exits 1; a failed step exits 1 as well. `exit` is called exactly once.
 */
export function createShutdown({ endPool, exit, deadlineMs = 25_000 }: ShutdownOptions) {
  const detached = new Set<Promise<unknown>>();
  let stopping: Promise<void> | undefined;

  async function drain(server: DrainableServer) {
    const closed = new Promise<void>((resolve, reject) => { server.close(error => (error ? reject(error) : resolve())); });
    // close() ends only the connections that are idle at that moment. A connection that was busy stays open after
    // its response (keep-alive) and would hold `closed` until the client hangs up, so keep ending idle ones.
    const sweep = setInterval(() => server.closeIdleConnections(), 100);
    try { await closed; } finally { clearInterval(sweep); }
    while (detached.size > 0) await Promise.allSettled([...detached]);
    await endPool();
  }

  return {
    /** Registers work that a response left running, so the pool outlives it. Returns the same promise. */
    track<T>(work: Promise<T>): Promise<T> {
      detached.add(work);
      const forget = () => { detached.delete(work); };
      work.then(forget, forget);
      return work;
    },
    stop(server: DrainableServer): Promise<void> {
      return stopping ??= (async () => {
        let finished = false;
        const finish = (code: number) => {
          if (finished) return;
          finished = true;
          clearTimeout(deadline);
          exit(code);
        };
        const deadline = setTimeout(() => {
          console.error('shutdown_deadline_exceeded');
          server.closeAllConnections();
          finish(1);
        }, deadlineMs);
        try {
          await drain(server);
          finish(0);
        } catch {
          console.error('shutdown_failed');
          finish(1);
        }
      })();
    },
  };
}
