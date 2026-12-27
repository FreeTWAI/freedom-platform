import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
// The Node host entry (apps/platform-api/src/server.ts) stopped by a signal, as a real process on a real socket:
// a request that is still arriving when the signal comes gets its normal answer, then the process exits 0.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { migrate } from '../../scripts/database.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set an isolated TEST_DATABASE_URL');
const schema = `fp_host_stop_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({ connectionString: url });
let child: ChildProcess | undefined, output = '';

const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
async function until(what: string, condition: () => boolean | Promise<boolean>, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) if (await condition()) return;
  assert.fail(`Timed out waiting until ${what}. Host output:\n${output}`);
}
async function freePort() {
  const probe = net.createServer();
  await new Promise<void>(resolve => { probe.listen(0, '127.0.0.1', resolve); });
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>(resolve => { probe.close(() => resolve()); });
  return port;
}
const refusesConnections = (port: number) => new Promise<boolean>(resolve => {
  const socket = net.connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); resolve(false); });
  socket.once('error', () => resolve(true));
});

before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
  try { await migrate(pool); } finally { await pool.end(); }
});
after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); }
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
});

async function startHost(env:NodeJS.ProcessEnv={}) {
  output='';
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const database = new URL(url!);
  database.searchParams.set('options', `-c search_path=${schema}`);
  child = spawn(process.execPath, ['--import', 'tsx', 'apps/platform-api/src/server.ts'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, ...env, FREEDOM_ENV: 'local', PORT: String(port), APP_ORIGIN: origin, DATABASE_URL: database.href },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', chunk => { output += chunk; });
  child.stderr!.on('data', chunk => { output += chunk; });
  const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
  await until('the host answers', async () => {
    assert.equal(child!.exitCode, null, `The host stopped while starting:\n${output}`);
    try { return (await fetch(`${origin}/api/v1/health`)).ok; } catch { return false; }
  });

  return {origin,port,exited};
}

test('local mail enables the Node password recovery endpoint',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'host-mail-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {origin,exited}=await startHost({FREEDOM_LOCAL_MAIL_DIR:dir,FREEDOM_PASSWORD_RESET_EMAIL_ENABLED:'true',FREEDOM_MESSAGE_IMAGE_ENABLED:'true'});
  try {
    const response=await fetch(origin+'/api/v1/auth/reset/request',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({email:'nobody@example.test'}),
    });
    assert.equal(response.status,200);
    assert.equal((await response.json()).requested,true);
    assert.match(output,/effective_features_off: .*message_image\(no_object_store\)/);
    assert.doesNotMatch(output,/password_reset_email|nobody@example/);
  } finally {child!.kill('SIGTERM');await exited;}
});

test('SIGTERM, even repeated, lets a request that is still arriving finish with its normal answer, then the host exits 0', async () => {
  const {origin,port,exited}=await startHost();
  // An unknown address is refused by the normal sign-in path, which reads the database after the body arrived.
  const body = JSON.stringify({ email: `nobody-${randomUUID()}@example.com`, password: 'synthetic-password-not-a-secret' });
  const control = await fetch(`${origin}/api/v1/auth/login`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body });
  await control.arrayBuffer();
  assert.equal(control.status, 401);

  const socket = net.connect(port, '127.0.0.1');
  let received = '';
  socket.setEncoding('utf8');
  socket.on('data', chunk => { received += chunk; });
  socket.on('error', () => {});
  try {
    socket.write(`POST /api/v1/auth/login HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\n`
      + `Content-Length: ${Buffer.byteLength(body)}\r\nExpect: 100-continue\r\n\r\n`);
    // The interim answer proves the host has taken the request; its body has not been sent yet.
    await until('the host has taken the request', () => received.includes('HTTP/1.1 100 Continue'));
    child!.kill('SIGTERM');
    await until('the stopping host refuses new connections', () => refusesConnections(port));
    child!.kill('SIGTERM'); // a second signal joins the stop under way instead of starting another cleanup
    socket.write(body);
    const answered = /HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 (\d{3}) /;
    await until('the request is answered', () => answered.test(received) || socket.destroyed);
    assert.equal(answered.exec(received)?.[1], '401', `The request in flight must get its normal answer. Received:\n${received}\nHost output:\n${output}`);
    // The client keeps its connection open; the host ends it and exits without waiting for the stop deadline.
    const ended = await Promise.race([exited, pause(20_000).then(() => 'still running' as const)]);
    assert.deepEqual(ended, [0, null], `Host output:\n${output}`);
    assert.doesNotMatch(output, /shutdown_/);
  } finally { socket.destroy(); }
});
