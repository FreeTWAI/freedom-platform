// Local runs share the reviewed pass list with CI. CI runs its own pinned copy.
// A file filter or explicit fixture runs once. --parallel shards only the full default pass.
import {E2E_DEFAULT_SHARDS, E2E_PLAN} from '../packages/contribution-tools/pinned-e2e.mjs';
import {e2ePort, requireDisposableDatabase} from '../packages/testing/e2e-origin.ts';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LINE_SPEC = 'tests/e2e/line-liff.spec.ts';
export const PRIVATE_AI_SPEC = 'tests/e2e/private-work-ai.spec.ts';
export const AVATAR_ASSET_SPEC = 'tests/e2e/member-avatar-asset.spec.ts';
export const STORE_PHOTO_SPEC = 'tests/e2e/hosted-store-photo.spec.ts';
export const MESSAGE_IMAGE_SPEC = 'tests/e2e/message-images.spec.ts';
export const FIRST_PARTICIPATION_SPEC = 'tests/e2e/first-participation.spec.ts';
export const NOTIFICATION_PREFERENCES_SPEC = 'tests/e2e/notification-preferences.spec.ts';
export const EVENT_PARTICIPATION_SPEC = 'tests/e2e/event-participation.spec.ts';

const TAKES_VALUE = new Set([
  '--add-reporter', '--browser', '--config', '-c', '--global-timeout', '--grep', '-g',
  '--grep-invert', '-G', '--last-failed-file', '--max-failures', '--output', '--repeat-each',
  '--reporter', '--retries', '--run-agents', '--shard', '--test-list', '--test-list-invert',
  '--timeout', '--trace', '--tsconfig', '--ui-host', '--ui-port', '--update-source-method',
  '--workers', '-j',
]);
const OPTIONAL_CHOICE = new Map([
  ['--debug', new Set(['inspector', 'cli'])],
  ['--update-snapshots', new Set(['all', 'changed', 'missing', 'none'])],
  ['-u', new Set(['all', 'changed', 'missing', 'none'])],
]);

function looksLikePathFilter(token) {
  return token.includes('/') || token.includes('\\') || /\.(?:[cm]?[jt]sx?)(?::\d+)?$/i.test(token);
}

export function explicitFileArgs(argv) {
  const files = [];
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') {
      files.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('-')) {
      files.push(token);
      continue;
    }
    if (token.includes('=')) continue;
    if (token === '--project') {
      while (index + 1 < argv.length && !argv[index + 1].startsWith('-') && !looksLikePathFilter(argv[index + 1])) index++;
      continue;
    }
    if (token === '--only-changed') {
      if (index + 1 < argv.length && !argv[index + 1].startsWith('-') && !looksLikePathFilter(argv[index + 1])) index++;
      continue;
    }
    const choices = OPTIONAL_CHOICE.get(token);
    if (choices) {
      if (index + 1 < argv.length && choices.has(argv[index + 1])) index++;
      continue;
    }
    if (TAKES_VALUE.has(token) && index + 1 < argv.length && !argv[index + 1].startsWith('-')) index++;
  }
  return files;
}

function terminalFlag(argv) {
  return argv.some(token => token === '--help' || token === '-h' || token === '--version' || token === '-V');
}

const fixtureFlags = E2E_PLAN.flatMap(pass => Object.keys(pass.env));

export function planE2e(argv, env = {}) {
  const args = [...argv];
  const single = [{args, env}];
  if (terminalFlag(args) || explicitFileArgs(args).length) return single;
  if (env.FREEDOM_E2E_LINE_FIXTURE === '1') return [{args: [...args, LINE_SPEC], env}];
  if (env.FREEDOM_E2E_EVENT_PARTICIPATION === '1') return [{args: [...args, EVENT_PARTICIPATION_SPEC], env}];
  if (env.FREEDOM_E2E_FIRST_PARTICIPATION === '1' || fixtureFlags.some(key => env[key] === '1')) return single;
  return E2E_PLAN.map(pass => pass.id === 'default' ? single[0] : {
    args: [...args, ...pass.files], env: {...env, ...pass.env},
  });
}

// Local opt-in only. Playwright creates a different random schema in every process.
// Keep one worker per server and never allow a later pass to erase an earlier trace.
function parallelBatches(env) {
  const plan = planE2e([], env);
  if (plan.length === 1 || env.FREEDOM_E2E_SCHEMA !== undefined) {
    throw Error('--parallel needs the full suite with automatic schemas and no fixture overrides.');
  }
  requireDisposableDatabase(env.TEST_DATABASE_URL);
  const firstPort = e2ePort(env.FREEDOM_E2E_PORT ?? String(E2E_DEFAULT_SHARDS[0].port));
  const shards = E2E_DEFAULT_SHARDS.map(({current, total}) => ({
    args: [`--shard=${current}/${total}`, `--output=test-results/shard-${current}`],
    env: {...env, FREEDOM_E2E_PORT: String(e2ePort(String(firstPort + current - 1)))},
  }));
  const fixtures = plan.slice(1).map(({args, env}, index) => [{
    args: [...args, `--output=test-results/${E2E_PLAN[index + 1].id}`],
    env: {...env, FREEDOM_E2E_PORT: String(firstPort)},
  }]);
  return [shards, ...fixtures];
}

export async function runE2e(argv, env, spawnPlaywright) {
  const parallel = argv.includes('--parallel');
  if (parallel && argv.length !== 1) throw Error('Use --parallel alone for a full local run.');
  const batches = parallel ? parallelBatches(env) : planE2e(argv, env).map(step => [step]);
  for (const batch of batches) {
    const results = await Promise.all(batch.map(({args, env}) => spawnPlaywright(args, env)));
    for (const result of results) {
      if (result?.signal || result?.code !== 0) return result ?? { code: 1, signal: null };
    }
  }
  return {code: 0, signal: null};
}

const root = fileURLToPath(new URL('..', import.meta.url));

function playwrightCommand(args) {
  try {
    const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
    return { command: process.execPath, argv: [cli, 'test', ...args] };
  } catch {
    return { command: 'playwright', argv: ['test', ...args] };
  }
}

export function spawnPlaywright(args, env) {
  const { command, argv } = playwrightCommand(args);
  return new Promise(resolveExit => {
    const child = spawn(command, argv, { cwd: root, env, stdio: 'inherit' });
    child.once('error', () => resolveExit({ code: 127, signal: null }));
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
  });
}

// Re-raise the child signal so the parent observes that signal. A numeric
// status is returned only when Playwright exited by itself.
export async function applyNativeExit(result) {
  if (result?.signal) {
    process.kill(process.pid, result.signal);
    await new Promise(() => {});
  }
  process.exit(result?.code ?? 1);
}

async function main() {
  await applyNativeExit(await runE2e(process.argv.slice(2), process.env, spawnPlaywright));
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) main();
