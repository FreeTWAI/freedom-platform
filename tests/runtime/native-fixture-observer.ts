import { readFile } from 'node:fs/promises';

async function readProcessFile(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return '';
    throw error;
  }
}

// The native fixture may finish before a host-wide /proc scan completes.
// Follow the launching thread and its children through the sandbox wrapper.
// The independent teardown checks still search the whole host for orphans.
export async function fixtureStarted(marker: string): Promise<boolean> {
  const pending = [String(process.pid)];
  const visited = new Set<string>();
  for (const pid of pending) {
    if (visited.has(pid)) continue;
    visited.add(pid);
    if (pid !== pending[0] && (await readProcessFile(`/proc/${pid}/comm`)).trim() === marker) return true;
    const children = await readProcessFile(`/proc/${pid}/task/${pid}/children`);
    pending.push(...(children.match(/\d+/g) ?? []));
  }
  return false;
}
