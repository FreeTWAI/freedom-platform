import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

test('Wrangler imports each share introduction file as text outside the JS entry', async () => {
  const sources = 'modules/community/share-introductions';
  const bundle = process.env.FREEDOM_WORKERD_BUNDLE_DIR ?? '.wrangler/dry-run/local';
  const entry = await readFile(join(bundle, 'worker.js'), 'utf8');
  const imports = new Map(Array.from(entry.matchAll(/from "\.\/([a-f0-9]+-(.+?\.json))"/g), match => [match[2], match[1]]));
  for (const name of await readdir(sources)) {
    if (!name.endsWith('.json')) continue;
    const file = imports.get(name);
    assert.ok(file, `missing Text import for ${name}`);
    const source = await readFile(join(sources, name));
    assert.ok(source.equals(await readFile(join(bundle, file))), name);
  }
  // esbuild escapes the Chinese text in its default ASCII output.
  const [first] = JSON.parse(await readFile(join(sources, 'agent-kit.json'), 'utf8'));
  const decoded = entry.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  assert.ok(!decoded.includes(first), 'agent-kit introduction bundled as JavaScript');
});
