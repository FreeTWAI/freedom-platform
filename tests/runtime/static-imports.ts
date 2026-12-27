import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';

/** Resolve a browser entry from the repo root, retaining dynamic edges only in the raw metadata. */
export function staticImports(root: string) {
  const {inputs} = buildSync({
    entryPoints: [root], bundle: true, write: false, metafile: true, packages: 'external',
    platform: 'browser', format: 'esm', loader: {'.css': 'empty'}, logLevel: 'silent',
  }).metafile!;
  const staticPaths = new Set<string>();
  function visit(path: string) {
    if (staticPaths.has(path)) return;
    assert.ok(inputs[path], `missing resolved graph input ${path}`);
    staticPaths.add(path);
    for (const dependency of inputs[path].imports) {
      if (!dependency.external && dependency.kind !== 'dynamic-import') visit(dependency.path);
    }
  }
  visit(root);
  return {root, inputs, staticPaths};
}
