// This entry has no quest data so login can cheaply recognize absent guest progress.
export const TESTER_PROGRESS_KEY = 'freedom-tester-map-progress-v1';
export type ProgressStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function testerProgressStorage(): ProgressStorage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; }
  catch { return null; }
}

export function readTesterProgressRecord(storage: Pick<ProgressStorage, 'getItem'> | null = testerProgressStorage()): unknown {
  try { return JSON.parse(storage?.getItem(TESTER_PROGRESS_KEY) ?? 'null'); }
  catch { return null; }
}

/** A precheck only. The lazy importer still validates group and step IDs. */
export function mayHaveGuestTesterProgress(): boolean {
  const value = readTesterProgressRecord();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.v === 1 && (typeof record.group === 'string' ||
    (Array.isArray(record.done) && record.done.some(id => typeof id === 'string')));
}
