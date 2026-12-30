import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { V4ModuleDefinition } from 'miniflare';

// Miniflare's V4 converter only loads the entry with scriptPath. Supply Wrangler's
// Text modules explicitly, including when a test wraps the real Worker.
export function workerBundle(directory = process.env.FREEDOM_WORKERD_BUNDLE_DIR ?? '.wrangler/dry-run/local', wrapper?: string) {
  const modulesRoot = resolve(directory);
  const modules: V4ModuleDefinition[] = [{ type: 'ESModule', path: join(modulesRoot, 'worker.js') }];
  if (wrapper) modules.unshift({ type: 'ESModule', path: join(modulesRoot, 'entry.js'), contents: wrapper });
  for (const name of readdirSync(modulesRoot)) {
    if (name.endsWith('.json')) modules.push({ type: 'Text', path: join(modulesRoot, name) });
  }
  return { modulesRoot, modules };
}
