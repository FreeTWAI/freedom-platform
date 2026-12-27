// Only the hosted controller reads the prefixed values. Plans use names alone.
import { requireRelease as check } from '../admission.mjs';

const id = Object.freeze({ limit: 512, allowPlain: true });
const credential = Object.freeze({ limit: 4096, allowPlain: false });
const policy = Object.freeze({
  LINE_LOGIN_CHANNEL_ID: id,
  LINE_LIFF_ID: id,
  LINE_MESSAGING_CHANNEL_SECRET: credential,
  LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: credential,
  GOOGLE_LOGIN_CLIENT_ID: id,
  GOOGLE_LOGIN_CLIENT_SECRET: credential,
});
const line = 'FREEDOM_LINE_ENABLED', google = 'FREEDOM_GOOGLE_LOGIN_ENABLED';
const recovery = 'FREEDOM_PASSWORD_RESET_EMAIL_ENABLED';
export const MAX_WORKER_BINDINGS = 256;

export function loginDecisions(selected) {
  return {
    checkLive: [line, google, recovery].some(name => Object.hasOwn(selected, name)),
    requireLoginSupport: [line, google].some(name => selected[name]?.value === 'true'),
  };
}

const valid = (name, value) => typeof value === 'string' && value.length > 0
  && value.length <= policy[name].limit && !/[^!-~]/.test(value);

export function validateLoginInputs(raw) {
  check(raw !== null && typeof raw === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(raw)), 'release_login_input_invalid');
  const inputs = {};
  for (const name of Reflect.ownKeys(raw)) {
    const { value, enumerable } = Object.getOwnPropertyDescriptor(raw, name);
    check(Object.hasOwn(policy, name) && enumerable && valid(name, value), 'release_login_input_invalid');
    inputs[name] = value;
  }
  return Object.freeze(inputs);
}

export function readLoginInputs(env) {
  const inputs = {};
  for (const name of Object.keys(policy)) {
    const key = 'RELEASE_INSTALL_' + name;
    if (!Object.hasOwn(env, key)) continue;
    const value = env[key];
    if (value !== undefined && value !== '') inputs[name] = value;
  }
  return validateLoginInputs(inputs);
}

export function operatorLoginInputs(credentials, mode, supported) {
  check(!supported || mode === 'deploy', 'release_login_input_invalid');
  if (!Object.hasOwn(credentials, 'loginBindings')) return Object.freeze({});
  check(supported, 'release_login_input_invalid');
  const inputs = validateLoginInputs(credentials.loginBindings);
  check(Object.keys(inputs).length > 0, 'release_login_input_invalid');
  return inputs;
}

function enabled(rows, name) {
  const flag = rows.get(name);
  if (!flag) return false;
  check(flag.type === 'plain_text' && ['true', 'false'].includes(flag.text), 'release_flag_live_binding_invalid');
  return flag.text === 'true';
}

export function planLoginBindings({ bindings, suppliedNames = [] }) {
  const expected = structuredClone(bindings);
  const rows = new Map(expected.map(row => [row.name, row]));
  check(rows.size === expected.length && Array.isArray(suppliedNames), 'release_login_binding_conflict');
  const uploadNames = [...suppliedNames];
  check(new Set(uploadNames).size === uploadNames.length
    && uploadNames.every(name => typeof name === 'string' && Object.hasOwn(policy, name)), 'release_login_binding_conflict');
  uploadNames.sort();
  for (const [name, rule] of Object.entries(policy)) {
    const row = rows.get(name);
    // An approved plain ID may remain in place. A supplied secret would
    // change its type, even if its bytes happened to match.
    if (row) check(row.type === 'secret_text' || (rule.allowPlain && row.type === 'plain_text'
      && !uploadNames.includes(name) && valid(name, row.text)), 'release_login_binding_conflict');
  }
  for (const name of uploadNames) {
    if (rows.has(name)) continue;
    const row = { name, type: 'secret_text' };
    expected.push(row);
    rows.set(name, row);
  }
  check(expected.length <= MAX_WORKER_BINDINGS, 'release_deploy_bindings_invalid');
  if (enabled(rows, line)) {
    check(rows.has('LINE_LOGIN_CHANNEL_ID') && rows.has('LINE_LIFF_ID'), 'release_line_bindings_missing');
  }
  if (enabled(rows, google)) {
    check(rows.has('GOOGLE_LOGIN_CLIENT_ID') && rows.has('GOOGLE_LOGIN_CLIENT_SECRET'), 'release_google_login_bindings_missing');
    const sender = rows.get('EMAIL');
    check(enabled(rows, recovery) && sender?.type === 'send_email' && Array.isArray(sender.allowed_sender_addresses)
      && sender.allowed_sender_addresses.includes('no-reply@mail.freetwai.com'), 'release_google_login_recovery_missing');
  }
  return { bindings: expected, uploadNames };
}
